//! CTR Web server: serves the page and the wasm. The multiplayer relay (WebSocket) will live here.
use axum::{http::{header, HeaderValue}, Router};
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

#[tokio::main]
async fn main() {
    let root = std::env::var("ROOT").unwrap_or_else(|_| "public".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());

    let app = Router::new()
        .fallback_service(ServeDir::new(&root))
        // browsers revalidate on every load: never a stale wasm after a rebuild
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-cache")));

    let addr = format!("0.0.0.0:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("port already in use?");
    println!("CTR Web: http://localhost:{port} (root {root})");
    axum::serve(listener, app).await.unwrap();
}
