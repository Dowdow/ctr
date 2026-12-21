//! One player's WebSocket: joins its room, then reads its messages (rate and size limits, silence and stall
//! timeouts) until it leaves. The rules themselves are in room.rs / rooms.rs.
use crate::{
    config::Config,
    room::{text, ClientMsg},
    rooms::Rooms,
};
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use std::{
    net::IpAddr,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{mpsc::channel, Notify},
    time::{interval, sleep_until, Instant},
};

/// Largest message accepted (the socket is closed beyond).
pub const MAX_MESSAGE: usize = 1024;
/// Messages queued for a slow client (~5 s of race inputs from 7 others): full, it is dropped.
const QUEUE: usize = 1024;
/// Pings keep idle lobbies alive through reverse proxies (they close idle connections) and get a pong back.
const PING_EVERY: Duration = Duration::from_secs(15);
/// A client silent this long (no message, no pong either) is dropped: its connection is dead.
const SILENCE: Duration = Duration::from_secs(40);
/// A racing client that sends no input this long is dropped: the others wait for its inputs (lockstep), and a page
/// whose engine froze still answers pings. Loading a track sends none either, so this stays well above a load.
/// Not applied to a racer alone in its race (nobody waits; its page sends no input then).
const NO_INPUT: Duration = Duration::from_secs(30);
/// A client sending more than this per window is dropped: a race needs ~31 messages/s (30 inputs + a hash), and a
/// flood would fill the other players' queues and get them kicked instead. The 5 s window absorbs the burst a client
/// sends after a network stall (~15 s of buffered inputs) without dropping it.
const RATE_WINDOW: Duration = Duration::from_secs(5);
const MAX_MESSAGES_PER_WINDOW: u32 = 600;

pub struct Request {
    /// address limit key (address::limit_key), also shown in the logs
    pub key: IpAddr,
    pub room: String,
    pub name: String,
    pub create: bool,
    /// the page comes from another build: refused ("reload the page")
    pub outdated: bool,
}

pub async fn run(socket: WebSocket, rooms: Arc<Mutex<Rooms>>, config: Arc<Config>, req: Request) {
    let Request {
        key,
        room: code,
        name,
        create,
        outdated,
    } = req;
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

    let joined = if outdated {
        Err("A new version of the game is available: reload the page.")
    } else {
        let mut rooms = rooms.lock().unwrap();
        rooms
            .join(&config, key, &code, name, create, tx.clone(), kick.clone())
            .inspect(|slot| {
                let players = rooms.rooms.get(&code).map_or(0, |r| r.players.len());
                println!(
                    "room {code}: slot {slot} joined from {key} ({players} players, {} rooms)",
                    rooms.rooms.len()
                );
            })
    };
    let slot = match joined {
        Ok(slot) => slot,
        Err(message) => {
            println!("room {code}: refused {key} ({message})");
            let _ = tx.try_send(text(json!({"t": "error", "message": message})));
            let _ = tx.try_send(Message::Close(None));
            return;
        }
    };

    let (mut window, mut count) = (Instant::now(), 0u32);
    let mut last_seen = Instant::now();
    // how often NO_INPUT is checked
    let mut check = interval(Duration::from_secs(5));
    let reason = loop {
        let msg = tokio::select! {
            m = stream.next() => match m {
                Some(Ok(m)) => m,
                Some(Err(_)) => break "protocol error or message too big",
                None => break "closed",
            },
            _ = sleep_until(last_seen + SILENCE) => break "silent",
            _ = kick.notified() => break "too slow",
            _ = check.tick() => {
                let rooms = rooms.lock().unwrap();
                let Some(room) = rooms.rooms.get(&code) else { break "room gone" };
                // only when another racer waits for our inputs: alone in the race, the page runs it as a solo race
                // and sends none (it used to be dropped after 30 s, "connection lost")
                if room.racers() > 1 && room.players.get(&slot).is_some_and(|p| !p.in_lobby && p.last_input.elapsed() >= NO_INPUT) {
                    break "no input during a race";
                }
                continue;
            }
        };
        last_seen = Instant::now();
        if window.elapsed() >= RATE_WINDOW {
            (window, count) = (Instant::now(), 0);
        }
        count += 1;
        if count > MAX_MESSAGES_PER_WINDOW {
            break "flooding";
        }
        let mut rooms = rooms.lock().unwrap();
        let Some(room) = rooms.rooms.get_mut(&code) else {
            break "room gone";
        };
        match msg {
            Message::Binary(data) => room.relay_input(slot, &data),
            Message::Text(t) => {
                if let Some(m) = ClientMsg::parse(&t) {
                    room.handle(slot, m, &config);
                }
            }
            Message::Close(_) => break "closed",
            _ => {}
        }
    };

    let left = rooms.lock().unwrap().leave(&code, slot);
    println!("room {code}: slot {slot} left, {reason} ({left} players)");
}
