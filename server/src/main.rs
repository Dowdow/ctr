//! HTTP side: static files (page, wasm) with their headers, and /ws for the rooms (lib.rs describes the protocol).
use axum::{
    extract::{ws::WebSocketUpgrade, ConnectInfo, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Extension, Router,
};
use ctr_server::{
    address::{client_ip, limit_key, same_origin},
    client::{self, Request, MAX_MESSAGE},
    config::Config,
    rooms::{player_name, room_code, Rooms},
};
use hyper::server::conn::http1;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use std::time::Duration;
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

/// The page loads only its own files and talks only to this server; wasm needs 'wasm-unsafe-eval'. No inline script
/// (hence web/pad-test.js beside pad-test.html) and no inline style (setting element.style from a script is allowed).
const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; \
                   img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/// Browser features the page never uses, denied (fullscreen, gamepads and screen orientation stay allowed). Not
/// `bluetooth`: Chromium doesn't know it and logs a console warning.
const PERMISSIONS: &str = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()";

#[derive(Clone)]
struct AppState {
    rooms: Arc<Mutex<Rooms>>,
    config: Arc<Config>,
    /// Build id written by the Docker build (file `version`); pages from another build are refused.
    build: Option<Arc<str>>,
}

#[tokio::main]
async fn main() {
    let root = std::env::var("ROOT").unwrap_or_else(|_| "public".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());
    let config = Config::from_env();
    let build = std::fs::read_to_string("version").ok().map(|v| Arc::from(v.trim()));
    println!(
        "CTR Web: http://localhost:{port} (root {root}, build {}, max rooms {} ({} per address), input delay {} frames, password {}, trusted proxies {})",
        build.as_deref().unwrap_or("unchecked"),
        config.max_rooms,
        config.rooms_per_address,
        config.input_delay,
        if config.password.is_some() { "required" } else { "none" },
        if config.trusted_proxies.is_empty() { "none".to_string() } else { config.trusted_proxies.iter().map(ToString::to_string).collect::<Vec<_>>().join(", ") },
    );
    let header = |name: header::HeaderName, value: &'static str| {
        SetResponseHeaderLayer::overriding(name, HeaderValue::from_static(value))
    };
    let app = Router::new()
        .route("/ws", get(ws_handler))
        .with_state(AppState {
            rooms: Arc::default(),
            config: Arc::new(config),
            build,
        })
        // ctr_web.wasm / .js have a .gz next to them, made by the Docker build (2.4 MB -> 0.8 MB)
        .fallback_service(ServeDir::new(&root).precompressed_gzip())
        // browsers revalidate on every load: never a stale wasm after a rebuild
        .layer(header(header::CACHE_CONTROL, "no-cache"))
        .layer(header(header::CONTENT_SECURITY_POLICY, CSP))
        .layer(header(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .layer(header(header::REFERRER_POLICY, "no-referrer"))
        .layer(header(
            header::HeaderName::from_static("cross-origin-opener-policy"),
            "same-origin",
        ))
        .layer(header(
            header::HeaderName::from_static("permissions-policy"),
            PERMISSIONS,
        ));

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}"))
        .await
        .expect("port already in use?");
    let shutdown = shutdown();
    tokio::pin!(shutdown);
    loop {
        let (tcp, peer) = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok(a) => a,
                Err(e) => {
                    // out of file descriptors and such: wait instead of spinning
                    eprintln!("accept failed: {e}");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            },
            _ = &mut shutdown => return,
        };
        // no Nagle: race inputs are tiny messages, 30 per second; held back until the previous one is acknowledged,
        // they would arrive one round trip late and stall the lockstep race (measured: 30 → 20 fps at 100 ms
        // between players)
        let _ = tcp.set_nodelay(true);
        let service = TowerToHyperService::new(app.clone().layer(Extension(ConnectInfo(peer))));
        tokio::spawn(async move {
            // HTTP/1 only (browsers and reverse proxies use it; WebSockets upgrade from it). axum::serve has no
            // header timeout: a client sending nothing, or its headers a byte at a time, held a socket forever.
            let _ = http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_TIMEOUT)
                .serve_connection(TokioIo::new(tcp), service)
                .with_upgrades()
                .await;
        });
    }
}

/// A connection must send a whole request's headers within this time (also the first one, so an idle socket is closed).
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);

/// docker stop sends SIGTERM (ignored by default as PID 1), Ctrl+C sends SIGINT. Open connections are cut on exit.
async fn shutdown() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
    tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
    println!("shutting down");
}

/// Logged once: a proxy sends X-Forwarded-For but is not trusted, so every player looks like the proxy.
static UNTRUSTED_PROXY_LOGGED: AtomicBool = AtomicBool::new(false);

/// A WebSocket for the rooms: refused (403) from another site's page, then the player's address (limit key) and the
/// query (`room`, `name`, `create`, `check`, build id `v`) are handed to client::run.
async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<HashMap<String, String>>,
    State(app): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let proxies = &app.config.trusted_proxies;
    if !same_origin(peer.ip(), &headers, proxies) {
        println!(
            "refused a WebSocket from {} (origin {:?}, host {:?})",
            limit_key(peer.ip()),
            headers.get(header::ORIGIN),
            headers.get(header::HOST)
        );
        return (StatusCode::FORBIDDEN, "cross-origin WebSocket refused").into_response();
    }
    let ip = client_ip(peer.ip(), &headers, proxies);
    if ip == peer.ip().to_canonical()
        && headers.contains_key("x-forwarded-for")
        && !UNTRUSTED_PROXY_LOGGED.swap(true, Ordering::Relaxed)
    {
        println!("X-Forwarded-For from {ip} ignored: if it is your reverse proxy, set TRUSTED_PROXIES (README), else every player counts as the proxy's address");
    }
    let req = Request {
        key: limit_key(ip),
        room: q.get("room").map(|r| room_code(r)).unwrap_or_default(),
        name: q.get("name").map(|n| player_name(n)).unwrap_or_default(),
        create: q.contains_key("create"),
        check: q.contains_key("check"),
        outdated: app
            .build
            .as_deref()
            .is_some_and(|b| q.get("v").map(String::as_str) != Some(b)),
    };
    ws.max_message_size(MAX_MESSAGE)
        .max_frame_size(MAX_MESSAGE)
        .on_upgrade(move |socket| client::run(socket, app.rooms, app.config, req))
}
