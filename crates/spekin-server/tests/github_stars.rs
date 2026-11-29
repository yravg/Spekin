//! OD-C10: `GET /api/github/spekin` through the router, fetch injected (offline).

use std::sync::Arc;

use async_trait::async_trait;
use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_server::stars::{StarsFetcher, StarsService};
use spekin_server::{AppState, router};
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

struct Fixed(Result<u64, String>);

#[async_trait]
impl StarsFetcher for Fixed {
    async fn fetch(&self) -> Result<u64, String> {
        self.0.clone()
    }
}

async fn get_stars(fetch: Result<u64, String>) -> (StatusCode, Value) {
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_stars(StarsService::new(Arc::new(Fixed(fetch))));
    let res = router(state)
        .oneshot(
            Request::builder()
                .uri("/api/github/spekin")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn returns_the_opendesign_repo_response_shape() {
    let (status, body) = get_stars(Ok(42)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["repo"], json!("yravg/Spekin"));
    assert_eq!(body["stargazers_count"], json!(42));
    assert_eq!(body["stale"], json!(false));
    assert!(body["fetchedAt"].as_i64().unwrap() > 1_700_000_000_000);
    assert_eq!(body.as_object().unwrap().len(), 4);
}

#[tokio::test]
async fn unreachable_github_with_empty_cache_is_503_json() {
    let (status, body) = get_stars(Err("offline".into())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], json!("github_unavailable"));
    assert!(body.get("stargazers_count").is_none());
}
