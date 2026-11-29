//! `cargo run -p spekin-cloud`: Spekin cloud on loopback (card OD-C8).
//! SPEKIN_CLOUD_BIND (default 127.0.0.1:8791), SPEKIN_CLOUD_PUBLIC_URL (default http://<bind>),
//! SPEKIN_CLOUD_DATA (folder for cloud.json; unset keeps accounts in memory only).

use std::sync::Arc;

use spekin_cloud::{Cloud, router, system_clock};

#[tokio::main]
async fn main() {
    let bind = std::env::var("SPEKIN_CLOUD_BIND").unwrap_or_else(|_| "127.0.0.1:8791".into());
    let public =
        std::env::var("SPEKIN_CLOUD_PUBLIC_URL").unwrap_or_else(|_| format!("http://{bind}"));
    let data = std::env::var_os("SPEKIN_CLOUD_DATA").map(std::path::PathBuf::from);
    let host = bind.rsplit_once(':').map_or(bind.as_str(), |(h, _)| h);
    if !matches!(host, "127.0.0.1" | "localhost" | "[::1]") {
        eprintln!(
            "spekin-cloud: binding to {bind}, which is not loopback; phase 1 has no TLS or rate limits"
        );
    }
    let cloud = Cloud::new(&public, data.clone(), system_clock())
        .unwrap_or_else(|e| panic!("cannot read cloud data in {data:?}: {e}"));
    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .unwrap_or_else(|e| panic!("cannot bind {bind}: {e}"));
    println!("spekin-cloud listening on {public}");
    axum::serve(listener, router(Arc::new(cloud)))
        .await
        .expect("server error");
}
