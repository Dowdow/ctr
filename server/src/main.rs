//! CTR Web server: serves the page and the wasm, and relays multiplayer rooms over WebSocket
//! (/ws?room=CODE&name=...&create=1 to host, without create to join).
//!
//! Lobby messages are JSON text. During a race each client sends a 12-byte binary input
//! [frame u32][buttons u32][sticks u32] (little endian); the server prepends the sender's slot and relays it
//! to the other players of the room. The server never simulates anything: clients run the game in lockstep.
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::{header, HeaderValue},
    response::Response,
    routing::get,
    Router,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

// shortcut: the engine keeps per-view data in 4-entry arrays, so 4 humans for now; raise to 8 once fixed
const MAX_PLAYERS: u8 = 4;
const INPUT_LEN: usize = 12;
/// Online races use driver 0's arcade model pack, which only holds the 8 base characters.
const BASE_CHARACTERS: u8 = 8;

struct Player {
    name: String,
    character: u8,
    in_lobby: bool,
    last_frame: u32,
    tx: UnboundedSender<Message>,
}

struct Room {
    players: BTreeMap<u8, Player>,
    track: u8,
    laps: u8,
}

impl Default for Room {
    fn default() -> Self {
        Room { players: BTreeMap::new(), track: 3, laps: 3 } // Crash Cove, 3 laps
    }
}

impl Room {
    fn host(&self) -> Option<u8> {
        self.players.keys().next().copied()
    }

    fn send_all(&self, msg: Message, except: Option<u8>) {
        for (slot, p) in &self.players {
            if Some(*slot) != except {
                let _ = p.tx.send(msg.clone());
            }
        }
    }

    fn character_free(&self, c: u8, except: u8) -> bool {
        c < BASE_CHARACTERS && self.players.iter().all(|(slot, p)| *slot == except || p.character != c)
    }

    fn broadcast_state(&self) {
        let players: Vec<Value> = self
            .players
            .iter()
            .map(|(slot, p)| json!({"slot": slot, "name": p.name, "character": p.character, "inLobby": p.in_lobby}))
            .collect();
        self.send_all(text(json!({"t": "room", "host": self.host(), "track": self.track, "laps": self.laps, "players": players})), None);
    }

    /// Host asked to start: everyone must be in the lobby with a distinct character.
    fn try_start(&mut self, from: u8) -> Result<(), &'static str> {
        if self.host() != Some(from) {
            return Err("only the host can start");
        }
        if self.players.values().any(|p| !p.in_lobby) {
            return Err("someone is still racing");
        }
        let mut chars: Vec<u8> = self.players.values().map(|p| p.character).collect();
        chars.sort();
        chars.dedup();
        if chars.len() != self.players.len() {
            return Err("two players picked the same character");
        }
        let roster: Vec<Value> = self.players.iter().map(|(slot, p)| json!({"slot": slot, "character": p.character})).collect();
        for p in self.players.values_mut() {
            p.in_lobby = false;
            p.last_frame = 0;
        }
        self.send_all(text(json!({"t": "start", "track": self.track, "laps": self.laps, "roster": roster})), None);
        Ok(())
    }
}

type Rooms = Arc<Mutex<HashMap<String, Room>>>;

fn text(v: Value) -> Message {
    Message::Text(v.to_string().into())
}

#[tokio::main]
async fn main() {
    let root = std::env::var("ROOT").unwrap_or_else(|_| "public".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());

    let app = Router::new()
        .route("/ws", get(ws_handler))
        .with_state(Rooms::default())
        .fallback_service(ServeDir::new(&root))
        // browsers revalidate on every load: never a stale wasm after a rebuild
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")));

    let addr = format!("0.0.0.0:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("port already in use?");
    println!("CTR Web: http://localhost:{port} (root {root})");
    axum::serve(listener, app).await.unwrap();
}

async fn ws_handler(ws: WebSocketUpgrade, Query(q): Query<HashMap<String, String>>, State(rooms): State<Rooms>) -> Response {
    let room = q.get("room").cloned().unwrap_or_else(|| "main".into());
    let room: String = room.trim().to_uppercase().chars().take(8).collect();
    let name: String = q.get("name").map(|n| n.trim().chars().take(16).collect()).unwrap_or_default();
    let create = q.contains_key("create");
    ws.on_upgrade(move |socket| client(socket, rooms, room, name, create))
}

async fn client(socket: WebSocket, rooms: Rooms, room_name: String, name: String, create: bool) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = unbounded_channel::<Message>();
    tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sink.send(msg).await.is_err() {
                break;
            }
        }
    });

    // host creates the room, others join an existing one; each gets the first free slot and character
    let slot = {
        let mut rooms = rooms.lock().unwrap();
        let refuse = |message: &str| {
            let _ = tx.send(text(json!({"t": "error", "message": message})));
            let _ = tx.send(Message::Close(None));
        };
        if create == rooms.contains_key(&room_name) {
            return refuse(if create { "This room code is already used, try again." } else { "No room with this code." });
        }
        let room = rooms.entry(room_name.clone()).or_default();
        let Some(slot) = (0..MAX_PLAYERS).find(|s| !room.players.contains_key(s)) else {
            return refuse("This room is full.");
        };
        let Some(character) = (0..BASE_CHARACTERS).find(|c| room.character_free(*c, slot)) else { return refuse("This room is full.") };
        let name = if name.is_empty() { format!("Player {}", slot + 1) } else { name };
        room.players.insert(slot, Player { name, character, in_lobby: true, last_frame: 0, tx: tx.clone() });
        let _ = tx.send(text(json!({"t": "welcome", "slot": slot})));
        room.broadcast_state();
        slot
    };

    while let Some(Ok(msg)) = stream.next().await {
        let mut rooms = rooms.lock().unwrap();
        let Some(room) = rooms.get_mut(&room_name) else { break };
        match msg {
            Message::Binary(data) if data.len() == INPUT_LEN => {
                if let Some(p) = room.players.get_mut(&slot) {
                    p.last_frame = u32::from_le_bytes([data[0], data[1], data[2], data[3]]);
                }
                let mut out = Vec::with_capacity(1 + INPUT_LEN);
                out.push(slot);
                out.extend_from_slice(&data);
                room.send_all(Message::Binary(out.into()), Some(slot));
            }
            Message::Text(t) => {
                let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                match v["t"].as_str() {
                    Some("pick") => {
                        let c = v["character"].as_u64().unwrap_or(u64::MAX).min(255) as u8;
                        if room.character_free(c, slot) {
                            if let Some(p) = room.players.get_mut(&slot) {
                                p.character = c;
                            }
                        } else {
                            let _ = tx.send(text(json!({"t": "error", "message": "This character is taken."})));
                        }
                        room.broadcast_state();
                    }
                    Some("settings") if room.host() == Some(slot) => {
                        room.track = v["track"].as_u64().unwrap_or(3).min(17) as u8;
                        room.laps = match v["laps"].as_u64() { Some(l @ (3 | 5 | 7)) => l as u8, _ => 3 };
                        room.broadcast_state();
                    }
                    Some("lobby") => {
                        if let Some(p) = room.players.get_mut(&slot) {
                            p.in_lobby = true;
                        }
                        room.broadcast_state();
                    }
                    Some("start") => {
                        if let Err(e) = room.try_start(slot) {
                            let _ = tx.send(text(json!({"t": "error", "message": e})));
                        }
                        room.broadcast_state();
                    }
                    Some("hash") => room.send_all(text(json!({"t": "hash", "slot": slot, "frame": v["frame"], "hash": v["hash"]})), Some(slot)),
                    _ => {}
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    // leave: the others use neutral inputs for this slot after the last frame it sent
    let mut rooms = rooms.lock().unwrap();
    if let Some(room) = rooms.get_mut(&room_name) {
        if let Some(p) = room.players.remove(&slot) {
            room.send_all(text(json!({"t": "left", "slot": slot, "after": p.last_frame})), None);
        }
        room.broadcast_state();
        if room.players.is_empty() {
            rooms.remove(&room_name);
        }
    }
}
