//! Shared by the tests of the engine routes (`engine_files.rs`, `engine_previews.rs`): a server
//! on a data folder, and requests to it.
#![allow(dead_code)]

use std::path::Path;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

pub const FIXTURE: &str = include_str!("../../../../fixtures/meranti-yard.json");
pub const HOST: &str = "127.0.0.1:8787";
pub const PAGE: &str = "<!doctype html><html><head><title>Gate log</title></head><body><h1>Gate log</h1></body></html>";
pub const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00];

pub fn app(data: &Path) -> Router {
    let state = AppState::from_fixture_json(FIXTURE)
        .expect("fixture")
        .with_projects(FsStore::open(data).expect("data folder"));
    router(state)
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub bytes: Vec<u8>,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&self.bytes).into_owned()))
    }
    pub fn header(&self, name: header::HeaderName) -> &str {
        self.headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
    }
}

pub async fn call(
    app: &Router,
    method: Method,
    path: &str,
    headers: &[(&str, &str)],
    body: Vec<u8>,
) -> Reply {
    let mut request = Request::builder().method(method).uri(path);
    if !headers.iter().any(|(name, _)| *name == "host") {
        request = request.header(header::HOST, HOST);
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    if !body.is_empty() {
        request = request.header(header::CONTENT_LENGTH, body.len());
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::from(body)).expect("request"))
        .await
        .expect("response");
    let (parts, body) = response.into_parts();
    let bytes = to_bytes(body, usize::MAX).await.expect("body").to_vec();
    Reply {
        status: parts.status,
        headers: parts.headers,
        bytes,
    }
}

pub async fn get(app: &Router, path: &str) -> Reply {
    call(app, Method::GET, path, &[], Vec::new()).await
}

pub async fn send_json(app: &Router, method: Method, path: &str, body: Value) -> Reply {
    let headers = [("content-type", "application/json")];
    call(app, method, path, &headers, body.to_string().into_bytes()).await
}

pub async fn post(app: &Router, path: &str, body: Value) -> Reply {
    send_json(app, Method::POST, path, body).await
}

/// `(field name, file name, bytes)`; a part without a file name is a text field.
pub async fn multipart(app: &Router, path: &str, parts: &[(&str, Option<&str>, &[u8])]) -> Reply {
    let mut body = Vec::new();
    for (name, file, bytes) in parts {
        body.extend_from_slice(b"--spk\r\n");
        let mut disposition = format!("Content-Disposition: form-data; name=\"{name}\"");
        if let Some(file) = file {
            disposition.push_str(&format!(
                "; filename=\"{file}\"\r\nContent-Type: application/octet-stream"
            ));
        }
        body.extend_from_slice(disposition.as_bytes());
        body.extend_from_slice(b"\r\n\r\n");
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(b"--spk--\r\n");
    let headers = [("content-type", "multipart/form-data; boundary=spk")];
    call(app, Method::POST, path, &headers, body).await
}

/// A project and the base path of its routes.
pub async fn project(app: &Router, id: &str) -> String {
    let made = post(
        app,
        "/od/api/projects",
        json!({"id": id, "name": "Meranti files", "metadata": {"kind": "prototype"}}),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{}", made.json());
    format!("/od/api/projects/{id}")
}

pub async fn write(app: &Router, base: &str, name: &str, content: &str) -> Value {
    let reply = post(
        app,
        &format!("{base}/files"),
        json!({"name": name, "content": content}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{name}: {}", reply.json());
    reply.json()
}
