//! OD-B1: `GET /api/health` in the engine's shape (ADR 0009). This server has no AMR terminal report
//! outbox, so the reporter's counts are always empty, as they are in an engine that sent nothing.

use axum::Json;
use serde_json::{Value, json};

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
