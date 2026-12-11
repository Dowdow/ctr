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
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};
use tokio::{
    sync::{
        mpsc::{channel, error::TrySendError, Sender},
        Notify,
    },
    time::{interval, timeout},
};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

// shortcut: the engine keeps per-view data in 4-entry arrays, so 4 humans for now; raise to 8 once fixed
const MAX_PLAYERS: u8 = 4;
const INPUT_LEN: usize = 12;
/// Online races use driver 0's arcade model pack, which only holds the 8 base characters.
const BASE_CHARACTERS: u8 = 8;
/// Limits for a public server: rooms (env MAX_ROOMS), message size, messages queued for a slow client (~10 s of race inputs).
static MAX_ROOMS: LazyLock<usize> = LazyLock::new(|| env_number("MAX_ROOMS", 64, 1, 10_000));
/// Lockstep input delay in frames (env INPUT_DELAY): more hides more latency but makes steering feel later (1 frame ≈ 33 ms).
static INPUT_DELAY: LazyLock<usize> = LazyLock::new(|| env_number("INPUT_DELAY", 3, 1, 15));
/// Tests only (env CTR_TEST_MODE=1): lets pages use their simulation test switches (?testitems, ?testfinish).
/// Off in production: a switch set on one page only would desync that player.
static TEST_MODE: LazyLock<bool> = LazyLock::new(|| std::env::var("CTR_TEST_MODE").is_ok_and(|v| v == "1"));
const MAX_MESSAGE: usize = 1024;
const QUEUE: usize = 1024;
/// Pings keep idle lobbies alive through reverse proxies; a client silent this long (no pong either) is dropped.
const PING_EVERY: Duration = Duration::from_secs(15);
const SILENCE: Duration = Duration::from_secs(40);
/// A client sending more than this per window is dropped: a race needs ~31 messages/s (30 inputs + a hash), and a
/// flood would fill the other players' queues and get them kicked instead. The 5 s window absorbs the burst a client
/// sends after a network stall (~15 s of buffered inputs) without dropping it.
const RATE_WINDOW: Duration = Duration::from_secs(5);
const MAX_MESSAGES_PER_WINDOW: u32 = 600;
/// The page loads only its own files and talks only to this server; wasm needs 'wasm-unsafe-eval'.
const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; \
                   img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

struct Player {
    name: String,
    character: u8,
    in_lobby: bool,
    last_frame: u32,
    tx: Sender<Message>,
    kick: Arc<Notify>,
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
                // a client too slow to drain its queue would miss inputs and stall the race: drop it instead
                if let Err(TrySendError::Full(_)) = p.tx.try_send(msg.clone()) {
                    p.kick.notify_one();
                }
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
        self.send_all(text(json!({"t": "start", "track": self.track, "laps": self.laps, "delay": *INPUT_DELAY, "testMode": *TEST_MODE, "roster": roster})), None);
        Ok(())
    }
}

type Rooms = Arc<Mutex<HashMap<String, Room>>>;

#[derive(Clone)]
struct AppState {
    rooms: Rooms,
    /// Build id written by the Docker build (file `version`); pages from another build are refused.
    build: Option<Arc<str>>,
}

/// Reads a number from the environment, clamped to [min, max]; unset or invalid gives the default.
fn env_number(name: &str, default: usize, min: usize, max: usize) -> usize {
    std::env::var(name).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(default).clamp(min, max)
}

fn text(v: Value) -> Message {
    Message::Text(v.to_string().into())
}

#[tokio::main]
async fn main() {
    let root = std::env::var("ROOT").unwrap_or_else(|_| "public".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());

    let build = std::fs::read_to_string("version").ok().map(|v| Arc::from(v.trim()));
    let app = Router::new()
        .route("/ws", get(ws_handler))
        .with_state(AppState { rooms: Rooms::default(), build: build.clone() })
        .fallback_service(ServeDir::new(&root).precompressed_gzip())
        // browsers revalidate on every load: never a stale wasm after a rebuild
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")))
        .layer(SetResponseHeaderLayer::overriding(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP)))
        .layer(SetResponseHeaderLayer::overriding(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::overriding(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")))
        .layer(SetResponseHeaderLayer::overriding(
            header::HeaderName::from_static("cross-origin-opener-policy"),
            HeaderValue::from_static("same-origin"),
        ));

    let addr = format!("0.0.0.0:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("port already in use?");
    println!(
        "CTR Web: http://localhost:{port} (root {root}, build {}, max rooms {}, input delay {} frames)",
        build.as_deref().unwrap_or("unchecked"),
        *MAX_ROOMS,
        *INPUT_DELAY
    );
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await.unwrap();
}

/// docker stop sends SIGTERM (ignored by default as PID 1), Ctrl+C sends SIGINT. Open WebSockets are cut on exit.
async fn shutdown() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
    tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
    println!("shutting down");
}

async fn ws_handler(ws: WebSocketUpgrade, Query(q): Query<HashMap<String, String>>, State(app): State<AppState>) -> Response {
    // only letters/digits reach the logs; a 5th one is kept so a longer code is refused, not cut
    let room: String = q.get("room").map(|r| r.to_uppercase().chars().filter(char::is_ascii_alphanumeric).take(5).collect()).unwrap_or_default();
    let name: String = q.get("name").map(|n| n.chars().filter(|c| !c.is_control()).take(64).collect::<String>().trim().to_string()).unwrap_or_default();
    let create = q.contains_key("create");
    let outdated = app.build.as_deref().is_some_and(|b| q.get("v").map(String::as_str) != Some(b));
    ws.max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| client(socket, app.rooms, room, name, create, outdated))
}

async fn client(socket: WebSocket, rooms: Rooms, room_name: String, name: String, create: bool, outdated: bool) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = channel::<Message>(QUEUE);
    let kick = Arc::new(Notify::new());
    tokio::spawn(async move {
        let mut ping = interval(PING_EVERY);
        loop {
            let msg = tokio::select! {
                m = rx.recv() => match m { Some(m) => m, None => break },
                _ = ping.tick() => Message::Ping(Default::default()),
            };
            if sink.send(msg).await.is_err() {
                break;
            }
        }
    });

    // host creates the room, others join an existing one; each gets the first free slot and character
    let slot = {
        let mut rooms = rooms.lock().unwrap();
        let refuse = |message: &str| {
            println!("room {room_name}: refused ({message})");
            let _ = tx.try_send(text(json!({"t": "error", "message": message})));
            let _ = tx.try_send(Message::Close(None));
        };
        if outdated {
            return refuse("A new version of the game is available: reload the page.");
        }
        // same rules as the page (web/boot.js): codes of 4 letters or digits, names of 2 to 16 characters
        if room_name.len() != 4 {
            return refuse("A room code has 4 letters or digits.");
        }
        if !(2..=16).contains(&name.chars().count()) {
            return refuse("Your name needs 2 to 16 characters.");
        }
        if create == rooms.contains_key(&room_name) {
            return refuse(if create { "This room code is already used, try again." } else { "No room with this code." });
        }
        if create && rooms.len() >= *MAX_ROOMS {
            return refuse("The server is full, try again later.");
        }
        let room = rooms.entry(room_name.clone()).or_default();
        let Some(slot) = (0..MAX_PLAYERS).find(|s| !room.players.contains_key(s)) else {
            return refuse("This room is full.");
        };
        let Some(character) = (0..BASE_CHARACTERS).find(|c| room.character_free(*c, slot)) else { return refuse("This room is full.") };
        room.players.insert(slot, Player { name, character, in_lobby: true, last_frame: 0, tx: tx.clone(), kick: kick.clone() });
        let _ = tx.try_send(text(json!({"t": "welcome", "slot": slot})));
        room.broadcast_state();
        println!("room {room_name}: slot {slot} joined ({} players, {} rooms)", room.players.len(), rooms.len());
        slot
    };

    let (mut window, mut count) = (tokio::time::Instant::now(), 0u32);
    let reason = loop {
        let msg = tokio::select! {
            m = timeout(SILENCE, stream.next()) => match m {
                Ok(Some(Ok(m))) => m,
                Ok(Some(Err(_))) => break "protocol error or message too big",
                Ok(None) => break "closed",
                Err(_) => break "silent",
            },
            _ = kick.notified() => break "too slow",
        };
        if window.elapsed() >= RATE_WINDOW {
            (window, count) = (tokio::time::Instant::now(), 0);
        }
        count += 1;
        if count > MAX_MESSAGES_PER_WINDOW {
            break "flooding";
        }
        let mut rooms = rooms.lock().unwrap();
        let Some(room) = rooms.get_mut(&room_name) else { break "room gone" };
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
                            let _ = tx.try_send(text(json!({"t": "error", "message": "This character is taken."})));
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
                            let _ = tx.try_send(text(json!({"t": "error", "message": e})));
                        }
                        room.broadcast_state();
                    }
                    Some("hash") => room.send_all(text(json!({"t": "hash", "slot": slot, "frame": v["frame"], "hash": v["hash"]})), Some(slot)),
                    _ => {}
                }
            }
            Message::Close(_) => break "closed",
            _ => {}
        }
    };

    // leave: the others use neutral inputs for this slot after the last frame it sent
    let mut rooms = rooms.lock().unwrap();
    if let Some(room) = rooms.get_mut(&room_name) {
        if let Some(p) = room.players.remove(&slot) {
            room.send_all(text(json!({"t": "left", "slot": slot, "after": p.last_frame})), None);
        }
        room.broadcast_state();
        println!("room {room_name}: slot {slot} left, {reason} ({} players)", room.players.len());
        if room.players.is_empty() {
            rooms.remove(&room_name);
        }
    }
}
