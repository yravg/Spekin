//! The engine's preview addresses: a short-lived scope per project, under which a sandboxed
//! frame may read the project's files. Held in memory, as the engine holds them.

use std::collections::HashMap;
use std::sync::Mutex;

/// An hour, as the engine's.
const TTL_MS: i64 = 60 * 60 * 1000;

/// What a previewed document may do: nothing beyond its own project.
pub(crate) const SANDBOX: &str = "allow-scripts allow-forms";
pub(crate) const CSP: &str = "sandbox allow-scripts allow-forms; default-src 'self' data: blob:; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";

/// `/^[A-Za-z0-9_-]{8,128}$/`.
pub(crate) fn is_scope(scope: &str) -> bool {
    (8..=128).contains(&scope.len())
        && scope
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
}

struct Scope {
    project: String,
    ends: i64,
    /// The end a bridged page is told: fixed, so the same file is served as the same bytes and
    /// its frame does not reload. Renewal moves `ends` only.
    page_ends: i64,
    /// Opened for bridged pages, and shared by them; one given out by `preview-url` is not.
    shared: bool,
}

#[derive(Default)]
pub(crate) struct Scopes(Mutex<HashMap<String, Scope>>);

impl Scopes {
    fn with<T>(&self, now: i64, f: impl FnOnce(&mut HashMap<String, Scope>) -> T) -> T {
        let mut scopes = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        scopes.retain(|_, scope| scope.ends > now);
        f(&mut scopes)
    }

    fn new_scope(project: &str, now: i64, shared: bool) -> Scope {
        Scope {
            project: project.to_owned(),
            ends: now + TTL_MS,
            page_ends: now + TTL_MS,
            shared,
        }
    }

    /// Open `scope` on a project: the time it ends.
    pub fn open(&self, scope: String, project: &str, now: i64) -> i64 {
        self.with(now, |scopes| {
            scopes.insert(scope, Self::new_scope(project, now, false));
            now + TTL_MS
        })
    }

    /// The scope a project's bridged pages read from, and the end those pages are told. Opened with
    /// `name` when there is none; using it does not renew it.
    pub fn acquire(&self, project: &str, now: i64, name: impl FnOnce() -> String) -> (String, i64) {
        self.with(now, |scopes| {
            let open = scopes
                .iter()
                .find(|(_, scope)| scope.shared && scope.project == project);
            if let Some((name, scope)) = open {
                return (name.clone(), scope.page_ends);
            }
            let name = name();
            scopes.insert(name.clone(), Self::new_scope(project, now, true));
            (name, now + TTL_MS)
        })
    }

    pub fn is_open(&self, scope: &str, project: &str, now: i64) -> bool {
        self.with(now, |scopes| {
            scopes.get(scope).is_some_and(|s| s.project == project)
        })
    }

    /// Give a live scope another hour.
    pub fn renew(&self, scope: &str, project: &str, now: i64) -> Option<i64> {
        self.with(now, |scopes| {
            let found = scopes.get_mut(scope).filter(|s| s.project == project)?;
            found.ends = now + TTL_MS;
            Some(found.ends)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_scope_ends_after_an_hour_unless_it_is_renewed() {
        let scopes = Scopes::default();
        assert_eq!(scopes.open("scope-one".into(), "gate", 0), TTL_MS);
        assert!(scopes.is_open("scope-one", "gate", TTL_MS - 1));
        assert!(!scopes.is_open("scope-one", "berth", 1));
        assert_eq!(scopes.renew("scope-one", "berth", 1), None);
        assert_eq!(scopes.renew("scope-one", "gate", 10), Some(10 + TTL_MS));
        assert!(scopes.is_open("scope-one", "gate", TTL_MS + 5));
        assert!(!scopes.is_open("scope-one", "gate", TTL_MS + 10));
        assert_eq!(scopes.renew("scope-one", "gate", TTL_MS + 10), None);
    }

    #[test]
    fn bridged_pages_share_one_scope_whose_page_time_never_moves() {
        let scopes = Scopes::default();
        scopes.open("one-shot".into(), "gate", 0);
        let new = |name: &'static str| move || name.to_owned();
        // A scope handed out by `preview-url` is never taken over.
        let first = scopes.acquire("gate", 1, new("scope-gate"));
        assert_eq!(first, ("scope-gate".to_owned(), 1 + TTL_MS));
        assert_eq!(scopes.acquire("gate", 5, new("unused")), first);
        assert_eq!(scopes.renew("scope-gate", "gate", 100), Some(100 + TTL_MS));
        assert_eq!(scopes.acquire("gate", 101, new("unused")), first);
        assert_eq!(
            scopes.acquire("berth", 101, new("scope-berth")).0,
            "scope-berth"
        );
        // After it ends, the next page gets a new one.
        let after = 100 + TTL_MS;
        assert_eq!(
            scopes.acquire("gate", after, new("scope-next")).0,
            "scope-next"
        );
    }
}
