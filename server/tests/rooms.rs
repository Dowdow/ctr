//! Rooms and race rules, without a network: each player is a message queue read back by the test.
use axum::extract::ws::Message;
use ctr_server::{
    config::Config,
    room::{ClientMsg, CHEATS},
    rooms::{player_name, room_code, Rooms, MAX_FAILED_JOINS},
};
use serde_json::Value;
use std::{collections::BTreeSet, net::IpAddr, sync::Arc, time::Duration};
use tokio::sync::{
    mpsc::{channel, Receiver},
    Notify,
};

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

/// A player's end of the room: what the server sent it.
#[derive(Debug)]
struct Client {
    rx: Receiver<Message>,
    slot: u8,
}

impl Client {
    /// JSON messages received since the last call (binary inputs skipped)
    fn json(&mut self) -> Vec<Value> {
        std::iter::from_fn(|| self.rx.try_recv().ok())
            .filter_map(|m| match m {
                Message::Text(t) => serde_json::from_str(&t).ok(),
                _ => None,
            })
            .collect()
    }
    fn inputs(&mut self) -> Vec<Vec<u8>> {
        std::iter::from_fn(|| self.rx.try_recv().ok())
            .filter_map(|m| match m {
                Message::Binary(b) => Some(b.to_vec()),
                _ => None,
            })
            .collect()
    }
}

fn join(
    rooms: &mut Rooms,
    config: &Config,
    from: &str,
    code: &str,
    name: &str,
    create: bool,
) -> Result<Client, &'static str> {
    let (tx, rx) = channel(64);
    let slot = rooms.join(
        config,
        ip(from),
        code,
        name.to_string(),
        create,
        tx,
        Arc::new(Notify::new()),
    )?;
    Ok(Client { rx, slot })
}

fn send(rooms: &mut Rooms, config: &Config, code: &str, who: &Client, msg: &str) {
    let m = ClientMsg::parse(msg).unwrap_or_else(|| panic!("not parsed: {msg}"));
    rooms.rooms.get_mut(code).unwrap().handle(who.slot, m, config);
}

fn last_of(msgs: &[Value], t: &str) -> Option<Value> {
    msgs.iter().rev().find(|m| m["t"] == t).cloned()
}

#[test]
fn codes_and_names() {
    assert_eq!(room_code("ab12"), "AB12");
    assert_eq!(room_code("a-b c1"), "ABC1");
    assert_eq!(
        room_code("abcdefgh"),
        "ABCDE",
        "kept long enough to be refused, not cut to a valid code"
    );
    assert_eq!(player_name("  Crash\u{0007} "), "Crash");
    assert_eq!(
        player_name("Co\u{202E}co\u{200B}"),
        "Coco",
        "text direction override and zero width space removed"
    );
    assert_eq!(player_name(&"x".repeat(100)).len(), 64);
}

#[test]
fn join_rules() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    assert!(
        join(&mut rooms, &config, "1.1.1.1", "AB", "Host", true).is_err(),
        "short code"
    );
    assert!(
        join(&mut rooms, &config, "1.1.1.1", "ABCD", "H", true).is_err(),
        "one-letter name"
    );
    assert!(
        join(&mut rooms, &config, "1.1.1.1", "ABCD", &"x".repeat(17), true).is_err(),
        "17-letter name"
    );
    let host = join(&mut rooms, &config, "1.1.1.1", "ABCD", "Host", true).unwrap();
    assert_eq!(host.slot, 0);
    assert!(
        join(&mut rooms, &config, "2.2.2.2", "ABCD", "Again", true).is_err(),
        "room code already used"
    );
    let guest = join(&mut rooms, &config, "2.2.2.2", "ABCD", "Guest", false).unwrap();
    assert_eq!(guest.slot, 1);
    let mut others: Vec<Client> = (2..8)
        .map(|i| join(&mut rooms, &config, "3.3.3.3", "ABCD", &format!("P{i}"), false).unwrap())
        .collect();
    assert!(
        join(&mut rooms, &config, "3.3.3.3", "ABCD", "Ninth", false).is_err(),
        "8 players at most"
    );
    let room = &rooms.rooms["ABCD"];
    let chars: BTreeSet<u8> = room.players.values().map(|p| p.character).collect();
    assert_eq!(chars.len(), 8, "each player gets a free character");
    // leaving frees the slot, the others hear when it left; the last one out closes the room
    rooms.leave("ABCD", 1);
    let left = last_of(&others[0].json(), "left").unwrap();
    assert_eq!((left["slot"].as_u64(), left["after"].as_u64()), (Some(1), Some(0)));
    assert_eq!(
        join(&mut rooms, &config, "4.4.4.4", "ABCD", "Late", false)
            .unwrap()
            .slot,
        1
    );
    for slot in 0..8 {
        rooms.leave("ABCD", slot);
    }
    assert!(rooms.rooms.is_empty());
    drop((host, guest));
}

#[test]
fn unknown_codes_limited_per_address() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let _host = join(&mut rooms, &config, "1.1.1.1", "REAL", "Host", true).unwrap();
    for i in 0..MAX_FAILED_JOINS {
        assert_eq!(
            join(&mut rooms, &config, "6.6.6.6", &format!("NO{i:02}"), "Guess", false).err(),
            Some("No room with this code.")
        );
    }
    assert!(
        join(&mut rooms, &config, "6.6.6.6", "REAL", "Guess", false)
            .unwrap_err()
            .starts_with("Too many"),
        "even a room that exists"
    );
    assert!(
        join(&mut rooms, &config, "7.7.7.7", "REAL", "Other", false).is_ok(),
        "another address"
    );
    // successful joins and creates are not counted
    for _ in 0..MAX_FAILED_JOINS + 1 {
        let c = join(&mut rooms, &config, "8.8.8.8", "REAL", "Friend", false).unwrap();
        rooms.leave("REAL", c.slot);
    }
}

#[test]
fn server_password() {
    let config = Config {
        password: Some("s3cret".into()),
        ..Config::default()
    };
    let mut rooms = Rooms::default();
    let (friend, guesser) = (ip("1.1.1.1"), ip("6.6.6.6"));
    assert!(rooms.check_password(&Config::default(), friend, "").is_ok(), "none set");
    for _ in 0..MAX_FAILED_JOINS + 1 {
        assert_eq!(
            rooms.check_password(&config, friend, ""),
            Err("This server needs a password.")
        );
    }
    assert!(rooms.check_password(&config, friend, "s3cret").is_ok());
    for _ in 0..MAX_FAILED_JOINS {
        assert_eq!(
            rooms.check_password(&config, guesser, "S3cret"),
            Err("Wrong server password.")
        );
    }
    assert!(
        rooms
            .check_password(&config, guesser, "s3cret")
            .unwrap_err()
            .starts_with("Too many"),
        "even the right one"
    );
    assert!(
        rooms.check_password(&config, friend, "s3cret").is_ok(),
        "another address"
    );
}

#[test]
fn rooms_per_address_and_server_full() {
    let config = Config {
        max_rooms: 6,
        rooms_per_address: 2,
        ..Config::default()
    };
    let mut rooms = Rooms::default();
    let _a = join(&mut rooms, &config, "1.1.1.1", "AAA1", "Host", true).unwrap();
    let _b = join(&mut rooms, &config, "1.1.1.1", "AAA2", "Host", true).unwrap();
    assert!(join(&mut rooms, &config, "1.1.1.1", "AAA3", "Host", true)
        .unwrap_err()
        .starts_with("Too many rooms"));
    // joining others' rooms is not limited
    let _c = join(&mut rooms, &config, "2.2.2.2", "BBB1", "Host", true).unwrap();
    let _j = join(&mut rooms, &config, "1.1.1.1", "BBB1", "Guest", false).unwrap();
    // a closed room frees its place
    rooms.leave("AAA1", 0);
    let _d = join(&mut rooms, &config, "1.1.1.1", "AAA3", "Host", true).unwrap();
    for (i, from) in ["3.3.3.3", "4.4.4.4", "9.9.9.9"].iter().enumerate() {
        join(&mut rooms, &config, from, &format!("CCC{i}"), "Host", true).unwrap();
    }
    assert_eq!(rooms.rooms.len(), 6, "AAA2, AAA3, BBB1 and three others");
    assert_eq!(
        join(&mut rooms, &config, "5.5.5.5", "FULL", "Host", true).err(),
        Some("The server is full, try again later.")
    );
}

#[test]
fn race_rules() {
    let config = Config {
        input_delay: 4,
        ..Config::default()
    };
    let mut rooms = Rooms::default();
    let mut host = join(&mut rooms, &config, "1.1.1.1", "RACE", "Host", true).unwrap();
    let mut guest = join(&mut rooms, &config, "2.2.2.2", "RACE", "Guest", false).unwrap();
    host.json();
    guest.json();
    send(&mut rooms, &config, "RACE", &guest, r#"{"t":"start"}"#);
    assert!(guest
        .json()
        .iter()
        .any(|m| m["t"] == "error" && m["message"] == "Only the host can start the race."));
    send(&mut rooms, &config, "RACE", &guest, r#"{"t":"pick","character":0}"#);
    assert!(guest.json().iter().any(|m| m["message"] == "This character is taken."));
    assert!(host.json().is_empty(), "a refused pick is answered to the picker only");
    // inputs only from racers
    rooms
        .rooms
        .get_mut("RACE")
        .unwrap()
        .relay_input(guest.slot, &[1, 0, 0, 0, 1, 0, 0, 0, 0x80, 0x80, 0, 0]);
    assert!(host.inputs().is_empty());
    send(&mut rooms, &config, "RACE", &host, r#"{"t":"start"}"#);
    let start = last_of(&guest.json(), "start").unwrap();
    assert_eq!(start["delay"], 4);
    assert_eq!(start["testMode"], false);
    assert_eq!(start["roster"].as_array().unwrap().len(), 2);
    host.json();
    rooms
        .rooms
        .get_mut("RACE")
        .unwrap()
        .relay_input(guest.slot, &[4, 0, 0, 0, 1, 0, 0, 0, 0x80, 0x80, 0, 0]);
    assert_eq!(
        host.inputs(),
        vec![vec![1, 4, 0, 0, 0, 1, 0, 0, 0, 0x80, 0x80, 0, 0]],
        "relayed with the sender's slot"
    );
    rooms.rooms.get_mut("RACE").unwrap().relay_input(guest.slot, &[5, 0, 0]);
    assert!(host.inputs().is_empty(), "wrong size dropped");
    send(&mut rooms, &config, "RACE", &guest, r#"{"t":"pick","character":9}"#);
    assert!(!host.json().iter().any(|m| m["t"] == "room"), "no pick during a race");
    send(&mut rooms, &config, "RACE", &host, r#"{"t":"start"}"#);
    assert!(host
        .json()
        .iter()
        .any(|m| m["message"] == "Someone is still racing: wait for the race to end."));
    send(&mut rooms, &config, "RACE", &host, r#"{"t":"lobby"}"#);
    send(&mut rooms, &config, "RACE", &guest, r#"{"t":"lobby"}"#);
    let room = last_of(&host.json(), "room").unwrap();
    assert!(room["players"].as_array().unwrap().iter().all(|p| p["inLobby"] == true));
    send(&mut rooms, &config, "RACE", &guest, r#"{"t":"lobby"}"#);
    assert!(
        host.json().is_empty(),
        "a repeated lobby message is answered to its sender only"
    );
}

#[test]
fn settings_and_cheats() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let mut host = join(&mut rooms, &config, "1.1.1.1", "OPTS", "Host", true).unwrap();
    let mut guest = join(&mut rooms, &config, "2.2.2.2", "OPTS", "Guest", false).unwrap();
    let room = last_of(&host.json(), "room").unwrap();
    assert_eq!(
        (
            room["difficulty"].as_u64(),
            room["cheats"].as_u64(),
            room["laps"].as_u64()
        ),
        (Some(1), Some(0), Some(3))
    );
    // only allowed cheats (no invisibility 0x8000), clamped difficulty, laps 1/3/5/7
    send(
        &mut rooms,
        &config,
        "OPTS",
        &host,
        &format!(
            r#"{{"t":"settings","track":3,"laps":1,"cheats":{},"difficulty":9}}"#,
            0x200 | 0x80000 | 0x8000 | 0x1
        ),
    );
    let room = last_of(&guest.json(), "room").unwrap();
    assert_eq!(room["cheats"].as_u64(), Some(0x200 | 0x80000));
    assert_eq!(CHEATS & 0x8000, 0, "permanent invisibility never allowed");
    assert_eq!((room["laps"].as_u64(), room["difficulty"].as_u64()), (Some(1), Some(3)));
    assert!(room["bots"].is_null());
    // bots: known characters only, once each, 7 at most, in order
    send(
        &mut rooms,
        &config,
        "OPTS",
        &host,
        r#"{"t":"settings","bots":[9,16,9,"x",0,1,2,3,4,5,6]}"#,
    );
    let room = last_of(&guest.json(), "room").unwrap();
    assert_eq!(room["bots"], serde_json::json!([9, 0, 1, 2, 3, 4, 5]));
    // two starting items: none kept
    send(
        &mut rooms,
        &config,
        "OPTS",
        &host,
        &format!(
            r#"{{"t":"settings","track":3,"laps":4,"cheats":{}}}"#,
            0x400 | 0x400000 | 0x10000
        ),
    );
    let room = last_of(&guest.json(), "room").unwrap();
    assert_eq!(
        (
            room["cheats"].as_u64(),
            room["laps"].as_u64(),
            room["difficulty"].as_u64()
        ),
        (Some(0x10000), Some(3), Some(1))
    );
    // the guest can't change them; the same settings again reach the host only
    send(&mut rooms, &config, "OPTS", &guest, r#"{"t":"settings","track":5}"#);
    send(
        &mut rooms,
        &config,
        "OPTS",
        &host,
        &format!(r#"{{"t":"settings","track":3,"laps":3,"cheats":{}}}"#, 0x10000),
    );
    assert!(guest.json().is_empty());
    assert_eq!(last_of(&host.json(), "room").unwrap()["track"], 3);
    // every page starts the race with them
    send(&mut rooms, &config, "OPTS", &host, r#"{"t":"start"}"#);
    let start = last_of(&guest.json(), "start").unwrap();
    assert_eq!(
        (start["cheats"].as_u64(), start["difficulty"].as_u64()),
        (Some(0x10000), Some(1))
    );
}

#[test]
fn cups() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let mut host = join(&mut rooms, &config, "1.1.1.1", "CUPS", "Host", true).unwrap();
    let mut guest = join(&mut rooms, &config, "2.2.2.2", "CUPS", "Guest", false).unwrap();
    send(
        &mut rooms,
        &config,
        "CUPS",
        &host,
        r#"{"t":"settings","track":3,"laps":3,"cup":2}"#,
    ); // Crystal Cup: 6, 0, 1, 8
    let mut tracks = vec![];
    for race in 0..4 {
        host.json();
        send(&mut rooms, &config, "CUPS", &host, r#"{"t":"start"}"#);
        tracks.push(last_of(&host.json(), "start").unwrap()["track"].as_u64().unwrap());
        if race == 0 {
            send(&mut rooms, &config, "CUPS", &guest, r#"{"t":"lobby"}"#);
            send(&mut rooms, &config, "CUPS", &guest, r#"{"t":"pick","character":9}"#);
            assert!(guest
                .json()
                .iter()
                .any(|m| m["message"] == "Characters are locked until the cup is over."));
        }
        send(&mut rooms, &config, "CUPS", &guest, r#"{"t":"result","order":[1,0,5]}"#); // not the host: ignored
        send(
            &mut rooms,
            &config,
            "CUPS",
            &host,
            r#"{"t":"result","order":[0,0,5,1,7,99]}"#,
        ); // duplicate, out of range
        send(&mut rooms, &config, "CUPS", &host, r#"{"t":"result","order":[5,1,0]}"#); // second result: ignored
        send(&mut rooms, &config, "CUPS", &host, r#"{"t":"lobby"}"#);
        send(&mut rooms, &config, "CUPS", &guest, r#"{"t":"lobby"}"#);
        assert_eq!(last_of(&host.json(), "room").unwrap()["cupRace"], race + 1);
    }
    assert_eq!(tracks, [6, 0, 1, 8]);
    let room = &rooms.rooms["CUPS"];
    assert_eq!(
        (room.points[0], room.points[5], room.points[1], room.points[7]),
        (36, 24, 12, 4)
    );
    send(&mut rooms, &config, "CUPS", &guest, r#"{"t":"pick","character":9}"#);
    assert_eq!(
        rooms.rooms["CUPS"].players[&guest.slot].character, 9,
        "pick allowed after the cup"
    );
    send(&mut rooms, &config, "CUPS", &host, r#"{"t":"start"}"#);
    let room = &rooms.rooms["CUPS"];
    assert_eq!(room.cup_race, 0);
    assert!(room.points.iter().all(|p| *p == 0), "a new cup");
}

/// A race input for `frame` (server/src/room.rs, INPUT_LEN), relayed as the player's socket would.
fn input(rooms: &mut Rooms, code: &str, who: &Client, frame: u8) {
    let data = [frame, 0, 0, 0, 0, 0, 0, 0, 0x80, 0x80, 0, 0];
    rooms.rooms.get_mut(code).unwrap().relay_input(who.slot, &data);
}

#[test]
fn stalled_racer_is_the_one_behind() {
    // the first frame a page sends is 3
    let config = Config {
        input_delay: 3,
        ..Config::default()
    };
    let mut rooms = Rooms::default();
    let host = join(&mut rooms, &config, "1.1.1.1", "SLOW", "Host", true).unwrap();
    let mut guest = join(&mut rooms, &config, "2.2.2.2", "SLOW", "Guest", false).unwrap();
    let now = Duration::ZERO; // every racer is silent for at least this long
    assert!(!rooms.rooms["SLOW"].stalled(0, now), "nobody races");
    send(&mut rooms, &config, "SLOW", &host, r#"{"t":"start"}"#);
    // the host froze after frame 3; the guest sent a few more frames, then waits for it
    input(&mut rooms, "SLOW", &host, 3);
    for frame in 3..=6 {
        input(&mut rooms, "SLOW", &guest, frame);
    }
    // a frame number out of order does not make it look ahead
    input(&mut rooms, "SLOW", &host, 200);
    input(&mut rooms, "SLOW", &host, 3);
    let room = &rooms.rooms["SLOW"];
    assert!(room.stalled(host.slot, now), "the frozen one");
    assert!(!room.stalled(guest.slot, now), "the one waiting for it");
    assert!(
        !room.stalled(host.slot, Duration::from_secs(30)),
        "not silent long enough"
    );
    // someone who only waited in the room leaves: the silence goes on
    let late = join(&mut rooms, &config, "3.3.3.3", "SLOW", "Late", false).unwrap();
    std::thread::sleep(Duration::from_millis(20));
    rooms.leave("SLOW", late.slot);
    assert!(rooms.rooms["SLOW"].stalled(host.slot, Duration::from_millis(20)));
    guest.json();
    rooms.leave("SLOW", host.slot);
    let left = last_of(&guest.json(), "left").unwrap();
    assert_eq!(left["after"], 3, "last frame it sent: its kart goes to the AI there");
    assert!(
        rooms.rooms["SLOW"].stalled(guest.slot, now),
        "alone, but it sent inputs: online"
    );
}

#[test]
fn racer_back_in_the_room_is_not_waited_for() {
    // the first frame a page sends is 3
    let config = Config {
        input_delay: 3,
        ..Config::default()
    };
    let mut rooms = Rooms::default();
    let mut host = join(&mut rooms, &config, "1.1.1.1", "BACK", "Host", true).unwrap();
    let guest = join(&mut rooms, &config, "2.2.2.2", "BACK", "Guest", false).unwrap();
    send(&mut rooms, &config, "BACK", &host, r#"{"t":"start"}"#);
    input(&mut rooms, "BACK", &guest, 3);
    host.json();
    // the guest's race ended first (out of sync)
    send(&mut rooms, &config, "BACK", &guest, r#"{"t":"lobby"}"#);
    let left = last_of(&host.json(), "left").unwrap();
    assert_eq!((left["slot"].as_u64(), left["after"].as_u64()), (Some(1), Some(3)));
    // the host never sent an input: a page alone in its race (solo) is not dropped for that
    assert!(!rooms.rooms["BACK"].stalled(host.slot, Duration::ZERO));
    // already in the room: said once
    send(&mut rooms, &config, "BACK", &guest, r#"{"t":"lobby"}"#);
    assert!(last_of(&host.json(), "left").is_none());
}

#[test]
fn slow_client_kicked() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let _host = join(&mut rooms, &config, "1.1.1.1", "KICK", "Host", true).unwrap();
    let kick = Arc::new(Notify::new());
    let (tx, _rx) = channel(1); // "welcome" fills it, the room state does not fit
    rooms
        .join(&config, ip("2.2.2.2"), "KICK", "Slow".into(), false, tx, kick.clone())
        .unwrap();
    assert!(futures_util::FutureExt::now_or_never(kick.notified()).is_some());
    // its writer gave up (client.rs drops the receiver)
    let kick = Arc::new(Notify::new());
    let (tx, rx) = channel(100);
    rooms
        .join(&config, ip("3.3.3.3"), "KICK", "Gone".into(), false, tx, kick.clone())
        .unwrap();
    drop(rx);
    rooms.rooms["KICK"].send_state(None);
    assert!(futures_util::FutureExt::now_or_never(kick.notified()).is_some());
}

#[test]
fn cup_result_counted_when_the_host_left() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let host = join(&mut rooms, &config, "1.1.1.1", "CUPH", "Host", true).unwrap();
    let guest = join(&mut rooms, &config, "2.2.2.2", "CUPH", "Guest", false).unwrap();
    let settings = r#"{"t":"settings","track":3,"laps":3,"cup":1}"#;
    send(&mut rooms, &config, "CUPH", &host, settings);
    send(&mut rooms, &config, "CUPH", &host, r#"{"t":"start"}"#);
    rooms.leave("CUPH", host.slot);
    // takes the free slot 0, lower than the guest's, but is neither the host nor in this race
    let late = join(&mut rooms, &config, "3.3.3.3", "CUPH", "Late", false).unwrap();
    assert_eq!(late.slot, 0);
    assert_eq!(rooms.rooms["CUPH"].host, guest.slot, "the one who took over stays host");
    let result = r#"{"t":"result","order":[1,0]}"#;
    send(&mut rooms, &config, "CUPH", &late, result);
    assert_eq!(rooms.rooms["CUPH"].cup_race, 0, "not from someone outside the race");
    send(&mut rooms, &config, "CUPH", &guest, result);
    let room = &rooms.rooms["CUPH"];
    assert_eq!((room.cup_race, room.points[1], room.points[0]), (1, 9, 6));
}

#[test]
fn messages_checked() {
    let config = Config::default();
    let mut rooms = Rooms::default();
    let mut host = join(&mut rooms, &config, "1.1.1.1", "MSGS", "Host", true).unwrap();
    let mut guest = join(&mut rooms, &config, "2.2.2.2", "MSGS", "Guest", false).unwrap();
    host.json();
    guest.json();
    // ping answered to its sender only
    send(&mut rooms, &config, "MSGS", &guest, r#"{"t":"ping","id":1234.5}"#);
    assert_eq!(last_of(&guest.json(), "pong").unwrap()["id"], 1234.5);
    assert!(host.json().is_empty());
    // hashes relayed as numbers only: anything else would reach 7 other pages as is
    send(
        &mut rooms,
        &config,
        "MSGS",
        &guest,
        r#"{"t":"hash","frame":30,"hash":4294967295}"#,
    );
    let h = last_of(&host.json(), "hash").unwrap();
    assert_eq!(
        (h["slot"].as_u64(), h["frame"].as_u64(), h["hash"].as_u64()),
        (Some(1), Some(30), Some(u32::MAX as u64))
    );
    for bad in [
        r#"{"t":"hash","frame":30,"hash":"a string instead of a number"}"#,
        r#"{"t":"hash","frame":30,"hash":{"a":[1,2,3]}}"#,
        r#"{"t":"hash","frame":-1,"hash":1}"#,
        r#"{"t":"hash","frame":4294967296,"hash":1}"#,
        r#"{"t":"hash","frame":30}"#,
        r#"{"t":"ping","id":"<b>x</b>"}"#,
        r#"{"t":"ping"}"#,
        r#"{"t":"nope"}"#,
        r#"[1,2]"#,
        r#"not json"#,
    ] {
        assert_eq!(ClientMsg::parse(bad), None, "{bad}");
    }
}
