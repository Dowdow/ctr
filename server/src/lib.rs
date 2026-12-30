//! CTR Web server: serves the page and the wasm, and relays multiplayer rooms over WebSocket
//! (/ws?room=CODE&name=...&create=1 to host, without create to join).
//!
//! With a server password (env SERVER_PASSWORD), the first message must be `password`; an `error` with `password: true`
//! asks the page for it. `/ws?check=1` only checks it (`unlocked` or `error`), for the page's first step.
//!
//! Lobby messages are JSON text (`ping` is answered with `pong` to the sender only, for the page's counter). During a
//! race each client sends a 12-byte binary input [frame u32][buttons u32][sticks u32] (little endian); the server
//! prepends the sender's slot and relays it to the other players of the room. The server never simulates anything:
//! clients run the game in lockstep. Cups (room setting `cup`): the server picks each race's track and adds up the
//! points from the finish order one page reports (`result`) at the end of each race.
//!
//! main.rs: HTTP (static files, headers, /ws) · client.rs: one socket · rooms.rs: rooms and who may join ·
//! room.rs: one room's rules · address.rs: player address, proxies, origin · config.rs: environment.
//! Tests: server/tests/ (no network) and tests/server-web.mjs (the running server, from outside).
pub mod address;
pub mod client;
pub mod config;
pub mod room;
pub mod rooms;
