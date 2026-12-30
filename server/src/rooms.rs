//! Every room of the server, and who may open or join one (codes, names, per-address limits). No sockets here
//! (server/tests/rooms.rs).
use crate::{config::Config, room::Room};
use axum::extract::ws::Message;
use std::{collections::HashMap, net::IpAddr, sync::Arc, time::Duration};
use tokio::{
    sync::{mpsc::Sender, Notify},
    time::Instant,
};

/// Joins with an unknown room code, and wrong server passwords, allowed per address and minute, then every join from it
/// is refused until the window ends: room codes are short, this keeps anyone from trying them all (the page draws 4 of 24 letters:
/// ~330,000 codes, ~23 days at this rate).
pub const MAX_FAILED_JOINS: u32 = 10;
const TOO_MANY: &str = "Too many wrong codes or passwords: wait a minute and try again.";
const FAILED_JOINS_WINDOW: Duration = Duration::from_secs(60);

pub struct Rooms {
    pub rooms: HashMap<String, Room>,
    /// joins with an unknown room code or a wrong password per address (limit key) since the window started
    failed_joins: (Instant, HashMap<IpAddr, u32>),
}

impl Default for Rooms {
    fn default() -> Rooms {
        Rooms {
            rooms: HashMap::new(),
            failed_joins: (Instant::now(), HashMap::new()),
        }
    }
}

/// Room codes: 4 letters or digits, upper case. Anything else is kept (cut at 5) so a wrong code is refused, not fixed,
/// and only letters and digits reach the logs.
pub fn room_code(raw: &str) -> String {
    raw.to_uppercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(5)
        .collect()
}

/// Names as shown to the others: without control or invisible characters (zero width, text direction overrides:
/// a name could otherwise pass for another one), cut at 64 before the length check.
pub fn player_name(raw: &str) -> String {
    let invisible = |c: char| {
        c.is_control()
            || matches!(c, '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}' | '\u{180E}'
                | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
                | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF9}'..='\u{FFFB}')
    };
    raw.chars()
        .filter(|c| !invisible(*c))
        .take(64)
        .collect::<String>()
        .trim()
        .to_string()
}

impl Rooms {
    /// The address used up its tries (MAX_FAILED_JOINS) for this window.
    fn blocked(&mut self, key: IpAddr) -> bool {
        if self.failed_joins.0.elapsed() >= FAILED_JOINS_WINDOW {
            self.failed_joins = (Instant::now(), HashMap::new());
        }
        self.failed_joins.1.get(&key).is_some_and(|n| *n >= MAX_FAILED_JOINS)
    }

    /// The server password (Config::password), before `join`. An empty one is a page that did not know it is needed:
    /// not counted as a try.
    pub fn check_password(&mut self, config: &Config, key: IpAddr, given: &str) -> Result<(), &'static str> {
        let Some(password) = &config.password else {
            return Ok(());
        };
        if self.blocked(key) {
            return Err(TOO_MANY);
        }
        if given == password {
            return Ok(());
        }
        if given.is_empty() {
            return Err("This server needs a password.");
        }
        *self.failed_joins.1.entry(key).or_default() += 1;
        Err("Wrong server password.")
    }

    /// The host creates the room (`create`), the others join an existing one. `key` is the address limit key
    /// (address::limit_key). Returns the player's slot, or the reason shown to the player.
    #[allow(clippy::too_many_arguments)]
    pub fn join(
        &mut self,
        config: &Config,
        key: IpAddr,
        code: &str,
        name: String,
        create: bool,
        tx: Sender<Message>,
        kick: Arc<Notify>,
    ) -> Result<u8, &'static str> {
        // same rules as the page (web/src/stores/lobby.ts): codes of 4 letters or digits, names of 2 to 16 characters
        if code.len() != 4 {
            return Err("A room code has 4 letters or digits.");
        }
        if !(2..=16).contains(&name.chars().count()) {
            return Err("Your name needs 2 to 16 characters.");
        }
        if !create && self.blocked(key) {
            return Err(TOO_MANY);
        }
        if create == self.rooms.contains_key(code) {
            if create {
                return Err("This room code is already used, try again.");
            }
            *self.failed_joins.1.entry(key).or_default() += 1;
            return Err("No room with this code.");
        }
        if create && self.rooms.values().filter(|r| r.creator == key).count() >= config.rooms_per_address {
            return Err("Too many rooms open from your address: close one and try again.");
        }
        if create && self.rooms.len() >= config.max_rooms {
            return Err("The server is full, try again later.");
        }
        self.rooms
            .entry(code.to_string())
            .or_insert_with(|| Room::new(key))
            .add(name, tx, kick)
    }

    /// The player leaves its room; an empty room is closed. Returns the players left in it.
    pub fn leave(&mut self, code: &str, slot: u8) -> usize {
        let Some(room) = self.rooms.get_mut(code) else { return 0 };
        room.remove(slot);
        let left = room.players.len();
        if left == 0 {
            self.rooms.remove(code);
        }
        left
    }
}
