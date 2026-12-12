//! `GET` and `PUT /od/api/app-config`: the engine's app settings in `$SPEKIN_DATA/od/app-config.json`
//! (ADR 0010: this server answers the engine's paths itself). Planning reads which agent the
//! person chose and saves a new choice. A `PUT` changes only the keys it names, and only keys
//! from [`WRITABLE`]; anything else is refused, so the page cannot write arbitrary settings.

use std::path::Path;

use axum::{
    Json,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value, json};
use tokio::sync::Mutex;

use crate::AppState;

/// The keys a `PUT` may set, each a string, `null` or (for `onboardingCompleted`) a boolean.
const WRITABLE: &[&str] = &[
    "agentId",
    "skillId",
    "designSystemId",
    "customInstructions",
    "onboardingCompleted",
];

/// One writer at a time, so two quick saves cannot lose each other's change.
static WRITE: Mutex<()> = Mutex::const_new(());

fn refuse(status: StatusCode, message: &str) -> Response {
    (
        status,
        Json(json!({"error": {"code": "BAD_REQUEST", "message": message}})),
    )
        .into_response()
}

/// Merge `change` into `config`. `Err` names the first key or value that is not allowed.
pub(crate) fn merge(config: &mut Map<String, Value>, change: &Value) -> Result<(), String> {
    let Some(change) = change.as_object() else {
        return Err("the body must be a JSON object".to_owned());
    };
    for (key, value) in change {
        if !WRITABLE.contains(&key.as_str()) {
            return Err(format!("`{key}` cannot be changed here"));
        }
        let ok = match value {
            Value::Null | Value::String(_) => key != "onboardingCompleted",
            Value::Bool(_) => key == "onboardingCompleted",
            _ => false,
        };
        if !ok {
            return Err(format!("`{key}` has a value of the wrong kind"));
        }
    }
    for (key, value) in change {
        config.insert(key.clone(), value.clone());
    }
    Ok(())
}

/// The stored settings; a missing or unreadable file reads as none, as the engine does.
async fn read(path: &Path) -> Map<String, Value> {
    match tokio::fs::read(path).await {
        Ok(bytes) => serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default(),
        Err(_) => Map::new(),
    }
}

pub(crate) async fn get_config(State(state): State<AppState>) -> Response {
    let config = match state.agents.data_dir() {
        Some(dir) => read(&dir.join("app-config.json")).await,
        None => Map::new(),
    };
    Json(json!({"config": config})).into_response()
}

pub(crate) async fn put_config(
    State(state): State<AppState>,
    body: Option<Json<Value>>,
) -> Response {
    let Some(Json(change)) = body else {
        return refuse(StatusCode::BAD_REQUEST, "the body must be a JSON object");
    };
    let Some(dir) = state.agents.data_dir() else {
        return refuse(
            StatusCode::SERVICE_UNAVAILABLE,
            "no data folder: start the server with SPEKIN_DATA",
        );
    };
    let _one = WRITE.lock().await;
    let path = dir.join("app-config.json");
    let mut config = read(&path).await;
    if let Err(why) = merge(&mut config, &change) {
        return refuse(StatusCode::BAD_REQUEST, &why);
    }
    let bytes = match serde_json::to_vec_pretty(&Value::Object(config.clone())) {
        Ok(bytes) => bytes,
        Err(_) => {
            return refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "the settings could not be written",
            );
        }
    };
    let tmp = dir.join("app-config.json.tmp");
    let saved = async {
        tokio::fs::create_dir_all(dir).await?;
        tokio::fs::write(&tmp, &bytes).await?;
        tokio::fs::rename(&tmp, &path).await
    }
    .await;
    if saved.is_err() {
        return refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "the settings could not be written",
        );
    }
    Json(json!({"config": config})).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn a_change_sets_only_the_keys_it_names() {
        let mut config = map(json!({"agentId": "codex", "telemetry": {"x": 1}}));
        merge(&mut config, &json!({"agentId": "claude"})).unwrap();
        assert_eq!(
            Value::Object(config),
            json!({"agentId": "claude", "telemetry": {"x": 1}})
        );
    }

    #[test]
    fn null_clears_a_choice_and_booleans_go_only_where_they_belong() {
        let mut config = map(json!({"agentId": "claude"}));
        merge(
            &mut config,
            &json!({"agentId": null, "onboardingCompleted": true}),
        )
        .unwrap();
        assert_eq!(
            Value::Object(config.clone()),
            json!({"agentId": null, "onboardingCompleted": true})
        );
        assert!(merge(&mut config, &json!({"agentId": true})).is_err());
        assert!(merge(&mut config, &json!({"onboardingCompleted": "yes"})).is_err());
    }

    #[test]
    fn unknown_keys_and_non_objects_are_refused_and_change_nothing() {
        let mut config = map(json!({"agentId": "claude"}));
        let before = config.clone();
        assert!(merge(&mut config, &json!({"agentId": "codex", "telemetry": {}})).is_err());
        assert!(merge(&mut config, &json!(["agentId"])).is_err());
        assert!(merge(&mut config, &json!({"agentId": 3})).is_err());
        assert_eq!(config, before);
    }
}
