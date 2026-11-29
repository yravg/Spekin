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

/// Scope -> (project, when it ends).
#[derive(Default)]
pub(crate) struct Scopes(Mutex<HashMap<String, (String, i64)>>);

impl Scopes {
    fn with<T>(&self, now: i64, f: impl FnOnce(&mut HashMap<String, (String, i64)>) -> T) -> T {
        let mut scopes = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        scopes.retain(|_, (_, ends)| *ends > now);
        f(&mut scopes)
    }

    /// Open `scope` on a project: the time it ends.
    pub fn open(&self, scope: String, project: &str, now: i64) -> i64 {
        self.with(now, |scopes| {
            scopes.insert(scope, (project.to_owned(), now + TTL_MS));
            now + TTL_MS
        })
    }

    pub fn is_open(&self, scope: &str, project: &str, now: i64) -> bool {
        self.with(now, |scopes| {
            scopes.get(scope).is_some_and(|(of, _)| of == project)
        })
    }

    /// Give a live scope another hour.
    pub fn renew(&self, scope: &str, project: &str, now: i64) -> Option<i64> {
        self.with(now, |scopes| {
            let (_, ends) = scopes.get_mut(scope).filter(|(of, _)| of == project)?;
            *ends = now + TTL_MS;
            Some(*ends)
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
}
