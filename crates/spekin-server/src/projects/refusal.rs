//! A refused request, in one of the engine's two error shapes.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use spekin_core::StoreError;

#[derive(Debug)]
pub(crate) struct Refusal {
    pub status: StatusCode,
    /// `None` answers `{"error": message}`, as the engine's tab routes do.
    code: Option<&'static str>,
    message: String,
    details: Option<Value>,
}

impl Refusal {
    /// The refusal's message.
    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code: Some(code),
            message: message.into(),
            details: None,
        }
    }

    /// The short shape: the message alone.
    pub fn plain(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            code: None,
            message: message.into(),
            details: None,
        }
    }

    /// The engine adds what more it knows, as for a refused form (OD-B3).
    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    /// The engine's most common refusal.
    pub fn bad(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "BAD_REQUEST", message)
    }

    pub fn not_found() -> Self {
        Self::new(StatusCode::NOT_FOUND, "PROJECT_NOT_FOUND", "not found")
    }

    /// A request this server cannot serve yet: it needs a part of the engine that is not
    /// ported. Refusing beats answering as if it had been done.
    pub fn not_ported(what: &str) -> Self {
        Self::new(
            StatusCode::NOT_IMPLEMENTED,
            "NOT_IMPLEMENTED",
            format!("{what} is not ported to this server yet: use the engine"),
        )
    }
}

impl From<StoreError> for Refusal {
    fn from(error: StoreError) -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            error.to_string(),
        )
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let mut body = match self.code {
            Some(code) => json!({"error": {"code": code, "message": self.message}}),
            None => json!({"error": self.message}),
        };
        if let Some(details) = self.details {
            body["error"]["details"] = details;
        }
        (self.status, Json(body)).into_response()
    }
}
