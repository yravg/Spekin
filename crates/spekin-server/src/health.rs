//! OD-B1: `GET /api/health` in the engine's shape (ADR 0009), plus `GET /api/health/ready`
//! container and VPS readiness probe (ENT-07 F785).

use axum::{Json, extract::State};
use serde_json::{Value, json};

use crate::{AppState, Backend};

pub(crate) async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        // The engine version whose behaviour this server mirrors (the pinned submodule).
        "version": crate::agents::engine_version(),
        "amrTerminalReporter": {
            "status": "active",
            "pending": 0,
            "delivered": 0,
            "unsupported": 0,
            "terminalFailed": 0,
            "oldestPendingAgeMs": null,
        },
    }))
}

pub(crate) async fn ready(State(s): State<AppState>) -> Json<Value> {
    let store_mode = if matches!(s.store, Backend::Pg(_)) {
        "pg"
    } else if s.projects.is_some() {
        "fs"
    } else {
        "memory"
    };
    Json(json!({
        "ok": true,
        "status": "ok",
        "version": crate::agents::engine_version(),
        "store": store_mode,
        "static_dist": s.static_dist.is_some(),
        "enterprise": true,
    }))
}
