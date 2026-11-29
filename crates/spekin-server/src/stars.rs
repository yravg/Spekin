//! `GET /api/github/spekin` (card OD-C10): the repo's star count for the star badge.
//!
//! Follows OpenDesign's `apps/daemon/src/routes/open-design-public-metadata.ts`
//! (`GET /api/github/open-design`) and `services/open-design-public-metadata.ts`:
//! the same response shape (`OpenDesignGithubRepoResponse`), a one-hour cache, a
//! 4 s fetch timeout, and the cached number returned with `stale: true` when
//! GitHub fails. One deliberate difference: with nothing cached, a failure is a
//! 503 (OpenDesign sends 502); the number is never made up.
//!
//! The decisions are the pure functions [`decide`] and [`settle`]; the fetch is
//! injected through [`StarsFetcher`], so every test runs offline. No token is
//! sent and the User-Agent is generic.

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use serde::Serialize;
use tokio::sync::Mutex;

/// The repository whose stars are shown.
pub const REPO: &str = "yravg/Spekin";
const REPO_API: &str = "https://api.github.com/repos/yravg/Spekin";
/// OpenDesign: `OPEN_DESIGN_GITHUB_CACHE_TTL_MS` (one hour).
pub const CACHE_TTL_MS: i64 = 60 * 60 * 1000;
/// OpenDesign: `OPEN_DESIGN_GITHUB_TIMEOUT_MS`.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(4);

/// `OpenDesignGithubRepoResponse` from `packages/contracts/src/api/github.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StarsResponse {
    pub repo: String,
    pub stargazers_count: u64,
    #[serde(rename = "fetchedAt")]
    pub fetched_at: i64,
    pub stale: bool,
}

/// A star count and when it was fetched (ms since the Unix epoch).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cached {
    pub stargazers_count: u64,
    pub fetched_at: i64,
}

/// What to do for one request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// The cache is younger than the TTL: serve it, `stale: false`.
    Serve(Cached),
    /// Missing or expired: ask GitHub.
    Fetch,
}

/// Cache freshness: a cached value is served while `now - fetched_at < ttl`.
pub fn decide(cache: Option<Cached>, now_ms: i64, ttl_ms: i64) -> Decision {
    match cache {
        Some(c) if now_ms - c.fetched_at < ttl_ms => Decision::Serve(c),
        _ => Decision::Fetch,
    }
}

/// Outcome of a fetch: the new cache, the value to answer with and its `stale` flag.
/// A failed fetch with a cache answers with that cache, `stale: true`; with no
/// cache it is an error (the caller returns 503).
pub fn settle(
    cache: Option<Cached>,
    fetched: Result<u64, String>,
    now_ms: i64,
) -> Result<(Option<Cached>, Cached, bool), String> {
    match fetched {
        Ok(count) => {
            let fresh = Cached {
                stargazers_count: count,
                fetched_at: now_ms,
            };
            Ok((Some(fresh), fresh, false))
        }
        Err(_) if cache.is_some() => {
            let old = cache.unwrap_or(Cached {
                stargazers_count: 0,
                fetched_at: 0,
            });
            Ok((cache, old, true))
        }
        Err(message) => Err(message),
    }
}

/// The only IO: read `stargazers_count` for the repo.
#[async_trait]
pub trait StarsFetcher: Send + Sync {
    async fn fetch(&self) -> Result<u64, String>;
}

/// Public GitHub REST, no token.
pub struct HttpStarsFetcher {
    client: reqwest::Client,
}

impl Default for HttpStarsFetcher {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpStarsFetcher {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(FETCH_TIMEOUT)
                .user_agent("spekin-server")
                .build()
                .unwrap_or_else(|_| reqwest::Client::new()),
        }
    }
}

#[async_trait]
impl StarsFetcher for HttpStarsFetcher {
    async fn fetch(&self) -> Result<u64, String> {
        let response = self
            .client
            .get(REPO_API)
            .header("accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("GitHub repo metadata request failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!(
                "GitHub repo metadata request failed with HTTP {}",
                response.status().as_u16()
            ));
        }
        let payload: serde_json::Value = response
            .json()
            .await
            .map_err(|e| format!("GitHub repo metadata was not JSON: {e}"))?;
        payload
            .get("stargazers_count")
            .and_then(serde_json::Value::as_u64)
            .ok_or_else(|| {
                "GitHub repo metadata did not include a numeric stargazers_count".to_string()
            })
    }
}

type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

/// Cache plus fetcher. The mutex is held across the fetch, so concurrent
/// requests share one upstream call (OpenDesign's `githubRepoInflight`).
pub struct StarsService {
    fetcher: Arc<dyn StarsFetcher>,
    clock: Clock,
    cache: Mutex<Option<Cached>>,
}

fn system_now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

impl StarsService {
    pub fn new(fetcher: Arc<dyn StarsFetcher>) -> Self {
        Self::with_clock(fetcher, Arc::new(system_now_ms))
    }

    pub fn with_clock(fetcher: Arc<dyn StarsFetcher>, clock: Clock) -> Self {
        Self {
            fetcher,
            clock,
            cache: Mutex::new(None),
        }
    }

    pub async fn read(&self) -> Result<StarsResponse, String> {
        let mut cache = self.cache.lock().await;
        let now = (self.clock)();
        let (value, stale) = match decide(*cache, now, CACHE_TTL_MS) {
            Decision::Serve(c) => (c, false),
            Decision::Fetch => {
                let fetched = self.fetcher.fetch().await;
                let (next, value, stale) = settle(*cache, fetched, (self.clock)())?;
                *cache = next;
                (value, stale)
            }
        };
        Ok(StarsResponse {
            repo: REPO.to_string(),
            stargazers_count: value.stargazers_count,
            fetched_at: value.fetched_at,
            stale,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};

    const C: Cached = Cached {
        stargazers_count: 7,
        fetched_at: 1_000,
    };

    #[test]
    fn empty_cache_fetches() {
        assert_eq!(decide(None, 5, CACHE_TTL_MS), Decision::Fetch);
    }

    #[test]
    fn young_cache_is_served() {
        assert_eq!(
            decide(Some(C), 1_000 + CACHE_TTL_MS - 1, CACHE_TTL_MS),
            Decision::Serve(C)
        );
    }

    #[test]
    fn cache_at_ttl_is_expired() {
        assert_eq!(
            decide(Some(C), 1_000 + CACHE_TTL_MS, CACHE_TTL_MS),
            Decision::Fetch
        );
    }

    #[test]
    fn success_replaces_cache_and_is_not_stale() {
        let (next, v, stale) = settle(Some(C), Ok(9), 5_000).unwrap();
        assert_eq!((v.stargazers_count, v.fetched_at, stale), (9, 5_000, false));
        assert_eq!(next, Some(v));
    }

    #[test]
    fn failure_with_cache_serves_old_value_stale() {
        let (next, v, stale) = settle(Some(C), Err("down".into()), 5_000).unwrap();
        assert_eq!((v, stale, next), (C, true, Some(C)));
    }

    #[test]
    fn failure_without_cache_is_an_error() {
        assert_eq!(settle(None, Err("down".into()), 5), Err("down".to_string()));
    }

    struct Fake {
        calls: AtomicUsize,
        results: std::sync::Mutex<Vec<Result<u64, String>>>,
    }

    #[async_trait]
    impl StarsFetcher for Fake {
        async fn fetch(&self) -> Result<u64, String> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.results.lock().unwrap().remove(0)
        }
    }

    fn service(results: Vec<Result<u64, String>>) -> (StarsService, Arc<Fake>, Arc<AtomicI64>) {
        let fake = Arc::new(Fake {
            calls: AtomicUsize::new(0),
            results: std::sync::Mutex::new(results),
        });
        let time = Arc::new(AtomicI64::new(10_000));
        let t = time.clone();
        let svc =
            StarsService::with_clock(fake.clone(), Arc::new(move || t.load(Ordering::SeqCst)));
        (svc, fake, time)
    }

    #[tokio::test]
    async fn second_read_comes_from_cache_then_expiry_refetches_and_failure_is_stale() {
        let (svc, fake, time) = service(vec![Ok(3), Err("down".into())]);
        let a = svc.read().await.unwrap();
        assert_eq!(
            (a.stargazers_count, a.stale, a.fetched_at),
            (3, false, 10_000)
        );
        assert_eq!(a.repo, "yravg/Spekin");
        let b = svc.read().await.unwrap();
        assert_eq!(b, a);
        assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
        time.store(10_000 + CACHE_TTL_MS, Ordering::SeqCst);
        let c = svc.read().await.unwrap();
        assert_eq!(
            (c.stargazers_count, c.stale, c.fetched_at),
            (3, true, 10_000)
        );
        assert_eq!(fake.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn failure_with_nothing_cached_errors() {
        let (svc, _, _) = service(vec![Err("down".into())]);
        assert!(svc.read().await.is_err());
    }

    #[test]
    fn response_json_matches_the_contract() {
        let v = serde_json::to_value(StarsResponse {
            repo: REPO.into(),
            stargazers_count: 1,
            fetched_at: 2,
            stale: false,
        })
        .unwrap();
        assert_eq!(
            v,
            serde_json::json!({"repo":"yravg/Spekin","stargazers_count":1,"fetchedAt":2,"stale":false})
        );
    }
}
