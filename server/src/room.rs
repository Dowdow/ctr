//! One room: its players and the race rules (host, characters, options, cups). No sockets here: each player is a
//! queue of outgoing messages, so the rules can be tested without a network (server/tests/rooms.rs).
use crate::config::Config;
use axum::extract::ws::Message;
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::{
    sync::{mpsc::Sender, Notify},
    time::Instant,
};

/// Every kart can be human (drivers 0..7); bots fill the others.
pub const MAX_PLAYERS: u8 = 8;
/// Race input: [frame u32][buttons u32][sticks u32], little endian.
pub const INPUT_LEN: usize = 12;
/// Characters 0..15, any of them online (the web engine loads each human's model).
pub const CHARACTERS: u8 = 16;
/// Arcade cups (engine table `ArcadeCups`, upstream game/LOAD/LOAD_Level.c), same list in web/src/stores/lobby.ts: Wumpa, Crystal,
/// Nitro, Crash. Room setting `cup` = 1..4 (0 = single race).
pub const CUPS: [[u8; 4]; 4] = [[3, 4, 2, 14], [6, 0, 1, 8], [9, 5, 10, 15], [12, 11, 7, 16]];
/// Cheats the host may pick (engine `gameMode2` bits, include/namespace_Main.h): Max Wumpa, infinite masks /
/// turbos / bombs (one of the three: the engine gives only one starting item), super engine, icy tracks, super turbo
/// pads, turbo counter. Everyone gets them, bots included. Permanent invisibility is left out on purpose.
pub const CHEATS: u32 = 0x200 | 0x400 | 0x800 | 0x400000 | 0x10000 | 0x80000 | 0x100000 | 0x8000000;
const CHEAT_ITEMS: u32 = 0x400 | 0x800 | 0x400000;
/// Cup points of the first four places, as in the original (`cupPointsPerPosition`, game/UI/UI_CupStandings.c).
pub const CUP_POINTS: [u16; 4] = [9, 6, 3, 1];

/// Characters of the bots, first choice first: the pages drop those taken by players, then the last ones for lack of karts
/// (`botsFor`, web/src/engine/net.ts). None: the original's bots; empty: no bots.
pub type Bots = Option<Vec<u8>>;
const MAX_BOTS: usize = 7;

/// A message from a page, checked: anything else (unknown type, wrong field types) is dropped.
#[derive(Debug, PartialEq)]
pub enum ClientMsg {
    Pick(u8),
    Settings {
        track: u8,
        laps: u8,
        cheats: u32,
        difficulty: u8,
        cup: u8,
        bots: Bots,
    },
    Lobby,
    Start,
    /// characters in finish order (end of a cup race)
    Result(Vec<u8>),
    /// the page's clock, sent back as is (round trip shown in the page)
    Ping(f64),
    /// desync check: hash of the race state at a frame, relayed to the others
    Hash {
        frame: u32,
        hash: u32,
    },
}

impl ClientMsg {
    pub fn parse(text: &str) -> Option<ClientMsg> {
        let v: Value = serde_json::from_str(text).ok()?;
        let u = |k: &str| v[k].as_u64();
        Some(match v["t"].as_str()? {
            "pick" => ClientMsg::Pick(u("character").unwrap_or(u64::MAX).min(255) as u8),
            "settings" => {
                let cheats = u("cheats").unwrap_or(0) as u32 & CHEATS;
                ClientMsg::Settings {
                    track: u("track").unwrap_or(3).min(17) as u8,
                    laps: match u("laps") {
                        Some(l @ (1 | 3 | 5 | 7)) => l as u8,
                        _ => 3,
                    },
                    // two starting items: the engine would give only one, keep none rather than guess
                    cheats: if (cheats & CHEAT_ITEMS).count_ones() > 1 {
                        cheats & !CHEAT_ITEMS
                    } else {
                        cheats
                    },
                    difficulty: u("difficulty").unwrap_or(1).min(3) as u8,
                    cup: u("cup").unwrap_or(0).min(CUPS.len() as u64) as u8,
                    bots: v["bots"].as_array().map(|list| {
                        let mut bots = vec![];
                        for c in list.iter().filter_map(Value::as_u64).filter(|c| *c < CHARACTERS as u64) {
                            if bots.len() < MAX_BOTS && !bots.contains(&(c as u8)) {
                                bots.push(c as u8);
                            }
                        }
                        bots
                    }),
                }
            }
            "lobby" => ClientMsg::Lobby,
            "start" => ClientMsg::Start,
            "result" => ClientMsg::Result(
                v["order"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default()
                    .iter()
                    .filter_map(Value::as_u64)
                    .filter(|c| *c < CHARACTERS as u64)
                    .map(|c| c as u8)
                    .collect(),
            ),
            "ping" => ClientMsg::Ping(v["id"].as_f64()?),
            "hash" => ClientMsg::Hash {
                frame: u32::try_from(u("frame")?).ok()?,
                hash: u32::try_from(u("hash")?).ok()?,
            },
            _ => return None,
        })
    }
}

pub struct Player {
    pub name: String,
    pub character: u8,
    pub in_lobby: bool,
    pub last_frame: u32,
    pub last_input: Instant,
    /// in this race
    pub sent_input: bool,
    pub tx: Sender<Message>,
    /// notified when the player's queue is full or closed: its socket loop drops it
    pub kick: Arc<Notify>,
}

impl Player {
    pub fn new(name: String, tx: Sender<Message>, kick: Arc<Notify>) -> Player {
        Player {
            name,
            character: 0,
            in_lobby: true,
            last_frame: 0,
            last_input: Instant::now(),
            sent_input: false,
            tx,
            kick,
        }
    }
}

pub struct Room {
    pub players: BTreeMap<u8, Player>,
    /// who created the room, then whoever took over (remove): kept, a newcomer in a lower slot does not become host
    pub host: u8,
    /// limit key of the address that created it (rooms per address, Config::rooms_per_address)
    pub creator: std::net::IpAddr,
    pub track: u8,
    pub laps: u8,
    /// engine cheat bits (CHEATS), the same for every player
    pub cheats: u32,
    /// bots: 0 easy, 1 medium, 2 hard, 3 extreme (the engine's "super hard" cheat)
    pub difficulty: u8,
    pub bots: Bots,
    /// 0 = single race, 1..4 = arcade cup (CUPS)
    pub cup: u8,
    /// cup races counted so far (4 = cup over, the next start begins a new one)
    pub cup_race: u8,
    /// cup points per character (humans and bots alike: every kart has a distinct character), so a player joining
    /// mid-cup takes over the points of the bot that drove their character
    pub points: [u16; CHARACTERS as usize],
    /// a cup race started and its result (finish order, from Room::reporter's page) has not come yet
    pub awaiting_result: bool,
}

pub fn text(v: Value) -> Message {
    Message::Text(v.to_string().into())
}

fn error(message: &str) -> Message {
    text(json!({"t": "error", "message": message}))
}

impl Room {
    pub fn new(creator: std::net::IpAddr) -> Room {
        // Crash Cove, 3 laps, medium bots
        Room {
            players: BTreeMap::new(),
            host: 0,
            creator,
            track: 3,
            laps: 3,
            cheats: 0,
            difficulty: 1,
            bots: None,
            cup: 0,
            cup_race: 0,
            points: [0; CHARACTERS as usize],
            awaiting_result: false,
        }
    }

    /// Adds a player in the first free slot with the first free character.
    pub fn add(&mut self, name: String, tx: Sender<Message>, kick: Arc<Notify>) -> Result<u8, &'static str> {
        let slot = (0..MAX_PLAYERS)
            .find(|s| !self.players.contains_key(s))
            .ok_or("This room is full.")?;
        let character = (0..CHARACTERS)
            .find(|c| self.character_free(*c, slot))
            .ok_or("This room is full.")?;
        let mut player = Player::new(name, tx, kick);
        player.character = character;
        let _ = player.tx.try_send(text(json!({"t": "welcome", "slot": slot})));
        self.players.insert(slot, player);
        self.send_state(None);
        Ok(slot)
    }

    /// Removes a player: the others use neutral inputs for its slot after the last frame it sent. If it was the host, the
    /// lowest slot takes over.
    pub fn remove(&mut self, slot: u8) {
        if let Some(p) = self.players.remove(&slot) {
            self.send_all(text(json!({"t": "left", "slot": slot, "after": p.last_frame})), None);
            if slot == self.host {
                self.host = self.players.keys().next().copied().unwrap_or(0);
            }
            // the others may have been waiting for it (stalled): their own silence counts from now
            if !p.in_lobby {
                for q in self.players.values_mut() {
                    q.last_input = Instant::now();
                }
            }
            self.send_state(None);
        }
    }

    pub fn send_all(&self, msg: Message, except: Option<u8>) {
        for (slot, p) in &self.players {
            if Some(*slot) != except {
                // a client too slow to drain its queue (full), or whose writer gave up on it (closed, client.rs), would
                // miss inputs and stall the race: drop it instead
                if p.tx.try_send(msg.clone()).is_err() {
                    p.kick.notify_one();
                }
            }
        }
    }

    fn reply(&self, slot: u8, msg: Message) {
        if let Some(p) = self.players.get(&slot) {
            let _ = p.tx.try_send(msg);
        }
    }

    fn character_free(&self, c: u8, except: u8) -> bool {
        c < CHARACTERS && self.players.iter().all(|(slot, p)| *slot == except || p.character != c)
    }

    /// A cup has started and is not over: characters are locked (points belong to characters).
    pub fn cup_running(&self) -> bool {
        self.cup > 0 && (self.awaiting_result || (1..4).contains(&self.cup_race))
    }

    fn reset_cup(&mut self) {
        self.cup_race = 0;
        self.points = [0; CHARACTERS as usize];
        self.awaiting_result = false;
    }

    /// The room as the pages show it, to everyone (`None`) or to one player (a refused or no-op request: its page
    /// goes back to the real state, without a message to the whole room for each click).
    pub fn send_state(&self, to: Option<u8>) {
        let players: Vec<Value> = self
            .players
            .iter()
            .map(|(slot, p)| json!({"slot": slot, "name": p.name, "character": p.character, "inLobby": p.in_lobby}))
            .collect();
        let msg = text(
            json!({"t": "room", "host": self.host, "track": self.track, "laps": self.laps,
            "cheats": self.cheats, "difficulty": self.difficulty, "bots": self.bots, "cup": self.cup, "cupRace": self.cup_race, "points": self.points, "players": players}),
        );
        match to {
            Some(slot) => self.reply(slot, msg),
            None => self.send_all(msg, None),
        }
    }

    /// A race input from `slot`, relayed to the others with the sender's slot in front. Only from players in the
    /// race: someone who joined since (maybe in a slot freed during it) has no kart there. Frames come one by one
    /// (web/src/engine/net.ts, `frame`): any other number is ignored, or a racer could claim a frame far ahead, stop, and have
    /// the ones waiting for it dropped in its place (`stalled`).
    pub fn relay_input(&mut self, slot: u8, data: &[u8]) {
        if data.len() != INPUT_LEN {
            return;
        }
        let Some(p) = self.players.get_mut(&slot).filter(|p| !p.in_lobby) else {
            return;
        };
        let frame = u32::from_le_bytes([data[0], data[1], data[2], data[3]]);
        if Some(frame) != p.last_frame.checked_add(1) {
            return;
        }
        p.last_frame = frame;
        p.sent_input = true;
        p.last_input = Instant::now();
        let mut out = Vec::with_capacity(1 + INPUT_LEN);
        out.push(slot);
        out.extend_from_slice(data);
        self.send_all(Message::Binary(out.into()), Some(slot));
    }

    /// Racers of this room still in a race.
    pub fn racers(&self) -> usize {
        self.players.values().filter(|p| !p.in_lobby).count()
    }

    /// This racer sent no input for `limit` and the others wait for it. They stop sending too (lockstep), so only the
    /// one furthest behind is to blame. Alone in its race, a page that never sent any runs a solo race; one that did still
    /// has the others waiting for it in the room.
    pub fn stalled(&self, slot: u8, limit: Duration) -> bool {
        let alone = self.racers() == 1;
        self.players.get(&slot).is_some_and(|p| {
            !p.in_lobby
                && (!alone || p.sent_input)
                && p.last_input.elapsed() >= limit
                && self
                    .players
                    .values()
                    .all(|q| q.in_lobby || q.last_frame >= p.last_frame)
        })
    }

    /// The racer whose cup result counts: the lowest slot still racing. Not the host: one who took over may have joined
    /// during the race and have none.
    fn reporter(&self) -> Option<u8> {
        self.players.iter().find(|(_, p)| !p.in_lobby).map(|(slot, _)| *slot)
    }

    /// A page's request. One that is refused or changes nothing is answered to its sender only (send_state).
    pub fn handle(&mut self, slot: u8, msg: ClientMsg, config: &Config) {
        let host = self.host == slot;
        match msg {
            ClientMsg::Pick(c) => {
                let in_lobby = self.players.get(&slot).is_some_and(|p| p.in_lobby);
                if self.cup_running() {
                    self.reply(slot, error("Characters are locked until the cup is over."));
                } else if !self.character_free(c, slot) {
                    self.reply(slot, error("This character is taken."));
                } else if let Some(p) = self.players.get_mut(&slot).filter(|p| in_lobby && p.character != c) {
                    p.character = c;
                    return self.send_state(None);
                }
                self.send_state(Some(slot));
            }
            ClientMsg::Settings {
                track,
                laps,
                cheats,
                difficulty,
                cup,
                bots,
            } if host => {
                let before = (self.track, self.laps, self.cheats, self.difficulty, self.cup);
                let bots_changed = self.bots != bots;
                self.bots = bots;
                (self.track, self.laps, self.cheats, self.difficulty) = (track, laps, cheats, difficulty);
                if cup != self.cup {
                    self.cup = cup;
                    self.reset_cup();
                }
                let changed = bots_changed || before != (self.track, self.laps, self.cheats, self.difficulty, self.cup);
                self.send_state(if changed { None } else { Some(slot) });
            }
            ClientMsg::Lobby => {
                let last = self.players.get_mut(&slot).filter(|p| !p.in_lobby).map(|p| {
                    p.in_lobby = true;
                    p.last_frame
                });
                // it sends no more inputs: a page still racing (out of sync) would wait for them forever. In sync, every
                // page ends its race at the same frame, before `after`
                if let Some(after) = last {
                    let left = text(json!({"t": "left", "slot": slot, "after": after}));
                    self.send_all(left, Some(slot));
                }
                self.send_state(if last.is_some() { None } else { Some(slot) });
            }
            ClientMsg::Start => match self.try_start(slot, config) {
                Ok(()) => self.send_state(None),
                Err(e) => {
                    self.reply(slot, error(e));
                    self.send_state(Some(slot));
                }
            },
            // end of a cup race: characters in finish order (every page sends it, the lockstep races are identical);
            // counted once per race
            ClientMsg::Result(order) if self.awaiting_result && self.reporter() == Some(slot) => {
                let mut seen = [false; CHARACTERS as usize];
                let mut place = 0;
                for c in order {
                    if place < CUP_POINTS.len() && !std::mem::replace(&mut seen[c as usize], true) {
                        self.points[c as usize] += CUP_POINTS[place];
                        place += 1;
                    }
                }
                self.cup_race += 1;
                self.awaiting_result = false;
                self.send_state(None);
            }
            // round trip time shown by the page (WebSocket pings are not visible to JavaScript)
            ClientMsg::Ping(id) => self.reply(slot, text(json!({"t": "pong", "id": id}))),
            ClientMsg::Hash { frame, hash } => self.send_all(
                text(json!({"t": "hash", "slot": slot, "frame": frame, "hash": hash})),
                Some(slot),
            ),
            // settings from someone else than the host, result from someone else than the reporter
            _ => {}
        }
    }

    /// Host asked to start: everyone must be in the lobby with a distinct character.
    fn try_start(&mut self, from: u8, config: &Config) -> Result<(), &'static str> {
        if self.host != from {
            return Err("Only the host can start the race.");
        }
        if self.players.values().any(|p| !p.in_lobby) {
            return Err("Someone is still racing: wait for the race to end.");
        }
        let mut chars: Vec<u8> = self.players.values().map(|p| p.character).collect();
        chars.sort();
        chars.dedup();
        if chars.len() != self.players.len() {
            return Err("Two players picked the same character.");
        }
        if self.cup > 0 && self.cup_race >= 4 {
            self.reset_cup(); // the last cup is over: a new one
        }
        // a cup race whose result never came (host's page crashed) is run again
        let track = if self.cup > 0 {
            CUPS[self.cup as usize - 1][self.cup_race as usize]
        } else {
            self.track
        };
        self.awaiting_result = self.cup > 0;
        let roster: Vec<Value> = self
            .players
            .iter()
            .map(|(slot, p)| json!({"slot": slot, "character": p.character}))
            .collect();
        for p in self.players.values_mut() {
            p.in_lobby = false;
            p.sent_input = false;
            p.last_frame = config.input_delay as u32 - 1; // the frames before are neutral, never sent
            p.last_input = Instant::now();
        }
        self.send_all(text(json!({"t": "start", "track": track, "laps": self.laps, "cheats": self.cheats, "difficulty": self.difficulty,
            "bots": self.bots, "cup": self.cup, "cupRace": self.cup_race, "delay": config.input_delay, "testMode": config.test_mode, "roster": roster})), None);
        Ok(())
    }
}
