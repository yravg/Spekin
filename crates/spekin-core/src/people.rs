//! People and access (S62, approved 13 Dec 2026; Clausarium's method). Who may sign in to this
//! Spekin from another device: an owner-managed list of e-mails, each with a personal code the
//! owner passes on. Pure rules: the server supplies the clock and the random bytes and keeps the
//! file (`$SPEKIN_DATA/people.json`, mode 0600, never in git). `tools/app/people.mjs` reads and
//! writes the same `secret` and `users[{ id, email, hash, disabled }]` fields.
//!
//! - A code is `HMAC-SHA256(secret, code)` in hex; the code itself is never stored.
//! - A wrong code never signs in. An unknown e-mail gets the same answer as a wrong code.
//! - Five wrong tries for one e-mail within 15 minutes lock that e-mail for 15 minutes.
//! - A session is a random token; only its SHA-256 is kept. A new code, a pause or a removal
//!   ends that person's sessions at once and remembers why, so the gate can say so.
//! - A person has a scope (item 92, owner 13 Dec 2026): none in the file means full access, as
//!   before; `samples` means read-only access to the sample projects ([`SAMPLE_PROJECTS`]), which
//!   the web gate enforces. A scope this version does not know reads as `samples`, never as full.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ts_rs::TS;

pub const TRIES: usize = 5;
pub const TRIES_WINDOW_SECS: i64 = 15 * 60;
pub const LOCK_SECS: i64 = 15 * 60;
/// "Stay signed in on this device for 30 days".
pub const STAY_SECS: i64 = 30 * 24 * 3600;
/// Without it, the session ends after 12 hours.
pub const SHORT_SECS: i64 = 12 * 3600;
/// Ended sessions are remembered this long, to tell a person why they were signed out.
const ENDED_KEEP_SECS: i64 = 30 * 24 * 3600;
const CODE_ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PeopleFile {
    pub secret: String,
    #[serde(default)]
    pub users: Vec<Person>,
    /// Recent wrong tries, by e-mail (known or not), UTC seconds.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub attempts: BTreeMap<String, Vec<i64>>,
    /// E-mails locked until a time, UTC seconds.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub locks: BTreeMap<String, i64>,
    /// Sessions the owner ended, with why.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ended: Vec<Ended>,
}

/// The sample projects a `samples` person may read (fictional, never anyone's real work).
/// The same list as `SAMPLE_PROJECT_IDS` in the sample (fixtures/meranti-yard.json); a test keeps them equal.
pub const SAMPLE_PROJECTS: &[&str] = &[
    "meranti-yard",
    "meranti-live",
    "kenari-fleet",
    "bakau-permits",
    "pelita-clinic",
    "rawa-warehouse",
    "tembaga-quote",
    "sagu-field",
];

/// What a person may see once signed in.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Scope {
    /// Everything the owner sees except People and access (the only scope before item 92).
    #[default]
    Full,
    /// Read-only, and only the sample projects.
    Samples,
}

impl Scope {
    /// The owner's choice when adding someone: absent or empty is full; anything else unknown is refused.
    pub fn parse(text: Option<&str>) -> Result<Self, PeopleError> {
        match text.map(str::trim).unwrap_or("") {
            "" | "full" => Ok(Scope::Full),
            "samples" => Ok(Scope::Samples),
            other => Err(PeopleError::BadScope(other.chars().take(40).collect())),
        }
    }

    pub const fn is_full(&self) -> bool {
        matches!(self, Scope::Full)
    }
}

impl<'de> Deserialize<'de> for Scope {
    /// From the file: `full` is full; anything else (a newer or mistyped scope) is the narrowest one.
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        Ok(if text == "full" {
            Scope::Full
        } else {
            Scope::Samples
        })
    }
}

/// Who a live session belongs to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionWho {
    pub email: String,
    pub scope: Scope,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub id: String,
    pub email: String,
    pub hash: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sessions: Vec<Session>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sign_in: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_device: Option<String>,
    /// When the code was made; `None` from older files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused_at: Option<i64>,
    /// Absent in older files, which means full.
    #[serde(default, skip_serializing_if = "Scope::is_full")]
    pub scope: Scope,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    /// SHA-256 of the token, hex.
    pub hash: String,
    pub expires: i64,
    pub device: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EndReason {
    /// The owner made a new code.
    Code,
    Paused,
    Removed,
    /// The session ran out or was signed out.
    Expired,
    /// No such session.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ended {
    pub hash: String,
    pub reason: EndReason,
    pub at: i64,
}

/// One row of People and access.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PersonView {
    pub email: String,
    pub status: PersonStatus,
    #[ts(type = "number | null")]
    pub last_sign_in: Option<i64>,
    pub last_device: Option<String>,
    #[ts(type = "number | null")]
    pub locked_until: Option<i64>,
    #[ts(type = "number | null")]
    pub paused_at: Option<i64>,
    pub scope: Scope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PersonStatus {
    Active,
    /// The code was never used.
    Unused,
    Locked,
    Paused,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PeopleError {
    #[error("give an e-mail address")]
    BadEmail,
    #[error("{0} is already on the list")]
    Exists(String),
    #[error("{0} is not on the list")]
    Missing(String),
    #[error("{0} is not a scope (full or samples)")]
    BadScope(String),
}

impl PeopleError {
    pub const fn code(&self) -> &'static str {
        match self {
            PeopleError::BadEmail => "bad_email",
            PeopleError::Exists(_) => "person_exists",
            PeopleError::Missing(_) => "person_missing",
            PeopleError::BadScope(_) => "bad_scope",
        }
    }
}

/// Why a sign-in was refused. Never says whether the e-mail is on the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignInRefused {
    Mismatch { tries_left: usize },
    Locked { until: i64 },
}

pub fn normal_email(email: &str) -> Option<String> {
    let e = email.trim().to_lowercase();
    let (user, host) = e.split_once('@')?;
    (!user.is_empty()
        && !host.is_empty()
        && !e.chars().any(char::is_whitespace)
        && !host.contains('@'))
    .then_some(e)
}

/// HMAC-SHA256 (RFC 2104) over SHA-256.
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let inner = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner);
    outer.finalize().into()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The stored form of a code (the same as `passcodeHash` in tools/app/people.mjs).
pub fn code_hash(secret: &str, code: &str) -> String {
    hex(&hmac_sha256(secret.as_bytes(), code.as_bytes()))
}

pub fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

/// Four groups of five letters and digits (about 99 bits) from 20 random bytes.
pub fn new_code(random: &[u8; 20]) -> String {
    let chars: Vec<char> = random
        .iter()
        .map(|b| CODE_ALPHABET[(*b as usize) % CODE_ALPHABET.len()] as char)
        .collect();
    chars
        .chunks(5)
        .map(|c| c.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join("-")
}

/// Constant-time compare of two hex strings of the same length.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

impl PeopleFile {
    pub fn new(secret: String) -> Self {
        Self {
            secret,
            ..Self::default()
        }
    }

    fn find(&self, email: &str) -> Option<usize> {
        self.users
            .iter()
            .position(|u| u.email.trim().to_lowercase() == email)
    }

    fn end_all(&mut self, i: usize, reason: EndReason, now: i64) {
        let sessions = std::mem::take(&mut self.users[i].sessions);
        self.ended.extend(sessions.into_iter().map(|s| Ended {
            hash: s.hash,
            reason,
            at: now,
        }));
    }

    fn tidy(&mut self, now: i64) {
        self.ended.retain(|e| now - e.at < ENDED_KEEP_SECS);
        self.locks.retain(|_, until| *until > now);
        for tries in self.attempts.values_mut() {
            tries.retain(|t| now - t < TRIES_WINDOW_SECS);
        }
        self.attempts.retain(|_, t| !t.is_empty());
        for u in &mut self.users {
            u.sessions.retain(|s| s.expires > now);
        }
    }

    /// The owner adds a person; the code is shown to the owner once.
    pub fn add(
        &mut self,
        email: &str,
        code: &str,
        id: String,
        scope: Scope,
        now: i64,
    ) -> Result<(), PeopleError> {
        let email = normal_email(email).ok_or(PeopleError::BadEmail)?;
        if self.find(&email).is_some() {
            return Err(PeopleError::Exists(email));
        }
        self.users.push(Person {
            id,
            email,
            hash: code_hash(&self.secret, code),
            code_at: Some(now),
            scope,
            ..Person::default()
        });
        Ok(())
    }

    /// A new code: the old one and every session of that person stop at once.
    pub fn renew(&mut self, email: &str, code: &str, now: i64) -> Result<(), PeopleError> {
        let i = self.index(email)?;
        self.end_all(i, EndReason::Code, now);
        let hash = code_hash(&self.secret, code);
        let p = &mut self.users[i];
        p.hash = hash;
        p.code_at = Some(now);
        p.last_sign_in = None;
        p.last_device = None;
        self.locks.remove(&p.email);
        self.attempts.remove(&p.email);
        Ok(())
    }

    pub fn pause(&mut self, email: &str, paused: bool, now: i64) -> Result<(), PeopleError> {
        let i = self.index(email)?;
        if paused {
            self.end_all(i, EndReason::Paused, now);
        }
        let p = &mut self.users[i];
        p.disabled = paused;
        p.paused_at = paused.then_some(now);
        Ok(())
    }

    pub fn remove(&mut self, email: &str, now: i64) -> Result<(), PeopleError> {
        let i = self.index(email)?;
        self.end_all(i, EndReason::Removed, now);
        self.users.remove(i);
        Ok(())
    }

    fn index(&self, email: &str) -> Result<usize, PeopleError> {
        let email = normal_email(email).ok_or(PeopleError::BadEmail)?;
        self.find(&email).ok_or(PeopleError::Missing(email))
    }

    /// E-mail and code from another device. On success the caller sets the session token's cookie.
    pub fn sign_in(
        &mut self,
        email: &str,
        code: &str,
        token: &str,
        device: &str,
        stay: bool,
        now: i64,
    ) -> Result<i64, SignInRefused> {
        self.tidy(now);
        let email = normal_email(email).unwrap_or_default();
        if let Some(until) = self.locks.get(&email) {
            return Err(SignInRefused::Locked { until: *until });
        }
        let given = code_hash(&self.secret, code.trim());
        let found = self.find(&email).filter(|i| !self.users[*i].disabled);
        // Compare against something either way, so an unknown e-mail takes as long as a wrong code.
        let stored = found.map_or_else(
            || code_hash(&self.secret, "\0no one"),
            |i| self.users[i].hash.clone(),
        );
        let right = same(&given, &stored) && found.is_some() && !code.trim().is_empty();
        if !right {
            let tries = self.attempts.entry(email.clone()).or_default();
            tries.push(now);
            let used = tries.len();
            if used >= TRIES {
                self.attempts.remove(&email);
                let until = now + LOCK_SECS;
                self.locks.insert(email, until);
                return Err(SignInRefused::Locked { until });
            }
            return Err(SignInRefused::Mismatch {
                tries_left: TRIES - used,
            });
        }
        let i = found.unwrap_or_default();
        self.attempts.remove(&email);
        let expires = now + if stay { STAY_SECS } else { SHORT_SECS };
        let p = &mut self.users[i];
        p.sessions.push(Session {
            hash: token_hash(token),
            expires,
            device: device.chars().take(60).collect(),
        });
        p.last_sign_in = Some(now);
        p.last_device = Some(device.chars().take(60).collect());
        Ok(expires)
    }

    /// Who a session token signs in, or why it does not.
    pub fn session(&self, token: &str, now: i64) -> Result<SessionWho, EndReason> {
        let hash = token_hash(token);
        for u in &self.users {
            if let Some(s) = u.sessions.iter().find(|s| same(&s.hash, &hash)) {
                return if u.disabled {
                    Err(EndReason::Paused)
                } else if s.expires <= now {
                    Err(EndReason::Expired)
                } else {
                    Ok(SessionWho {
                        email: u.email.clone(),
                        scope: u.scope,
                    })
                };
            }
        }
        Err(self
            .ended
            .iter()
            .find(|e| same(&e.hash, &hash))
            .map_or(EndReason::Unknown, |e| e.reason))
    }

    pub fn sign_out(&mut self, token: &str, now: i64) {
        let hash = token_hash(token);
        for u in &mut self.users {
            u.sessions.retain(|s| !same(&s.hash, &hash));
        }
        self.ended.push(Ended {
            hash,
            reason: EndReason::Expired,
            at: now,
        });
    }

    /// People and access, in the order they were added.
    pub fn view(&self, now: i64) -> Vec<PersonView> {
        self.users
            .iter()
            .map(|u| {
                let locked_until = self.locks.get(&u.email).copied().filter(|t| *t > now);
                let status = if u.disabled {
                    PersonStatus::Paused
                } else if locked_until.is_some() {
                    PersonStatus::Locked
                } else if u.last_sign_in.is_none() {
                    PersonStatus::Unused
                } else {
                    PersonStatus::Active
                };
                PersonView {
                    email: u.email.clone(),
                    status,
                    last_sign_in: u.last_sign_in,
                    last_device: u.last_device.clone(),
                    locked_until,
                    paused_at: u.paused_at,
                    scope: u.scope,
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000;

    fn file() -> PeopleFile {
        let mut f = PeopleFile::new("s".repeat(43));
        f.add(
            "Rina@Meranti.example",
            "abcde-fghjk-mnpqr-stuvw",
            "r1".into(),
            Scope::Full,
            NOW,
        )
        .unwrap();
        f
    }

    #[test]
    fn reads_the_older_passcode_file_and_its_passcode_still_signs_in() {
        // The shape tools/app/people.mjs wrote before S62: no sessions, locks or dates.
        let old = r#"{"secret":"old-secret","users":[{"id":"a1","email":"rina@meranti.example","hash":"755108d2319b5e157fec1b4ae0a6d3edf0c8fd2ac5baa8a2583eeef7571bea23"}]}"#;
        let mut f: PeopleFile = serde_json::from_str(old).unwrap();
        assert_eq!(f.users[0].code_at, None);
        // No scope in an older file means full access, as before item 92.
        assert_eq!(f.users[0].scope, Scope::Full);
        assert!(
            f.sign_in(
                "rina@meranti.example",
                "my old passcode",
                "t1",
                "Phone",
                true,
                NOW
            )
            .is_ok()
        );
    }

    #[test]
    fn hmac_matches_rfc_4231_case_2() {
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn a_code_has_four_groups_of_five() {
        let c = new_code(&[7; 20]);
        assert_eq!(c.len(), 23);
        assert_eq!(c.split('-').count(), 4);
    }

    #[test]
    fn the_right_code_signs_in_and_a_wrong_one_never_does() {
        let mut f = file();
        assert_eq!(
            f.sign_in("rina@meranti.example", "wrong", "t0", "iPhone", true, NOW),
            Err(SignInRefused::Mismatch { tries_left: 4 })
        );
        assert_eq!(f.session("t0", NOW), Err(EndReason::Unknown));
        let exp = f
            .sign_in(
                " RINA@meranti.example ",
                "abcde-fghjk-mnpqr-stuvw",
                "t1",
                "iPhone",
                true,
                NOW,
            )
            .unwrap();
        assert_eq!(exp, NOW + STAY_SECS);
        assert_eq!(
            f.session("t1", NOW + 10),
            Ok(SessionWho {
                email: "rina@meranti.example".into(),
                scope: Scope::Full
            })
        );
        assert_eq!(f.view(NOW)[0].status, PersonStatus::Active);
    }

    #[test]
    fn five_wrong_tries_lock_the_email_and_an_unknown_email_reads_the_same() {
        let mut f = file();
        for left in [4, 3, 2, 1] {
            assert_eq!(
                f.sign_in("rina@meranti.example", "x", "t", "d", false, NOW),
                Err(SignInRefused::Mismatch { tries_left: left })
            );
        }
        assert_eq!(
            f.sign_in("rina@meranti.example", "x", "t", "d", false, NOW),
            Err(SignInRefused::Locked {
                until: NOW + LOCK_SECS
            })
        );
        // Locked: even the right code waits.
        assert_eq!(
            f.sign_in(
                "rina@meranti.example",
                "abcde-fghjk-mnpqr-stuvw",
                "t",
                "d",
                false,
                NOW + 60
            ),
            Err(SignInRefused::Locked {
                until: NOW + LOCK_SECS
            })
        );
        assert_eq!(f.view(NOW + 60)[0].status, PersonStatus::Locked);
        assert!(
            f.sign_in(
                "rina@meranti.example",
                "abcde-fghjk-mnpqr-stuvw",
                "t",
                "d",
                false,
                NOW + LOCK_SECS + 1
            )
            .is_ok()
        );
        assert_eq!(
            f.sign_in("nobody@x.example", "x", "t", "d", false, NOW),
            Err(SignInRefused::Mismatch { tries_left: 4 })
        );
    }

    #[test]
    fn a_new_code_a_pause_or_a_removal_ends_sessions_and_says_why() {
        let mut f = file();
        f.sign_in(
            "rina@meranti.example",
            "abcde-fghjk-mnpqr-stuvw",
            "a",
            "d",
            true,
            NOW,
        )
        .unwrap();
        f.renew("rina@meranti.example", "new00-new00-new00-new00", NOW)
            .unwrap();
        assert_eq!(f.session("a", NOW), Err(EndReason::Code));
        assert!(
            f.sign_in(
                "rina@meranti.example",
                "abcde-fghjk-mnpqr-stuvw",
                "b",
                "d",
                true,
                NOW
            )
            .is_err()
        );
        f.sign_in(
            "rina@meranti.example",
            "new00-new00-new00-new00",
            "c",
            "d",
            true,
            NOW,
        )
        .unwrap();
        f.pause("rina@meranti.example", true, NOW).unwrap();
        assert_eq!(f.session("c", NOW), Err(EndReason::Paused));
        assert!(
            f.sign_in(
                "rina@meranti.example",
                "new00-new00-new00-new00",
                "e",
                "d",
                true,
                NOW
            )
            .is_err()
        );
        f.pause("rina@meranti.example", false, NOW).unwrap();
        f.sign_in(
            "rina@meranti.example",
            "new00-new00-new00-new00",
            "g",
            "d",
            true,
            NOW,
        )
        .unwrap();
        f.remove("rina@meranti.example", NOW).unwrap();
        assert_eq!(f.session("g", NOW), Err(EndReason::Removed));
    }

    #[test]
    fn the_js_people_file_reads() {
        let f: PeopleFile = serde_json::from_str(
            r#"{"secret":"x","users":[{"id":"a","email":"a@b.c","hash":"00","disabled":true}]}"#,
        )
        .unwrap();
        assert!(f.users[0].disabled);
        assert_eq!(f.view(NOW)[0].status, PersonStatus::Paused);
    }

    #[test]
    fn a_session_ends_at_its_time() {
        let mut f = file();
        f.sign_in(
            "rina@meranti.example",
            "abcde-fghjk-mnpqr-stuvw",
            "s",
            "d",
            false,
            NOW,
        )
        .unwrap();
        assert_eq!(f.session("s", NOW + SHORT_SECS), Err(EndReason::Expired));
    }

    #[test]
    fn the_owner_picks_a_scope_and_an_unknown_one_is_refused() {
        assert_eq!(Scope::parse(None), Ok(Scope::Full));
        assert_eq!(Scope::parse(Some("")), Ok(Scope::Full));
        assert_eq!(Scope::parse(Some("full")), Ok(Scope::Full));
        assert_eq!(Scope::parse(Some(" samples ")), Ok(Scope::Samples));
        assert_eq!(
            Scope::parse(Some("admin")),
            Err(PeopleError::BadScope("admin".into()))
        );
        assert_eq!(PeopleError::BadScope("x".into()).code(), "bad_scope");
    }

    #[test]
    fn a_samples_person_keeps_the_scope_in_the_file_their_session_and_the_list() {
        let mut f = file();
        f.add(
            "bot+aside@example.com",
            "zzzzz-yyyyy-xxxxx-wwwww",
            "b1".into(),
            Scope::Samples,
            NOW,
        )
        .unwrap();
        let text = serde_json::to_string(&f).unwrap();
        // Full people are written exactly as before; only the samples person carries a scope.
        assert_eq!(text.matches("\"scope\"").count(), 1);
        assert!(text.contains("\"scope\":\"samples\""));
        let mut back: PeopleFile = serde_json::from_str(&text).unwrap();
        assert_eq!(back, f);
        back.sign_in(
            "bot+aside@example.com",
            "zzzzz-yyyyy-xxxxx-wwwww",
            "t9",
            "Mac",
            true,
            NOW,
        )
        .unwrap();
        assert_eq!(
            back.session("t9", NOW + 1),
            Ok(SessionWho {
                email: "bot+aside@example.com".into(),
                scope: Scope::Samples
            })
        );
        let view = back.view(NOW);
        assert_eq!(view[0].scope, Scope::Full);
        assert_eq!(view[1].scope, Scope::Samples);
        // A new code keeps the scope.
        back.renew("bot+aside@example.com", "new", NOW + 2).unwrap();
        assert_eq!(back.users[1].scope, Scope::Samples);
    }

    #[test]
    fn a_scope_this_version_does_not_know_reads_as_samples_never_full() {
        let text = r#"{"secret":"s","users":[{"id":"a","email":"a@x.io","hash":"h","scope":"admin"},{"id":"b","email":"b@x.io","hash":"h","scope":"full"}]}"#;
        let f: PeopleFile = serde_json::from_str(text).unwrap();
        assert_eq!(f.users[0].scope, Scope::Samples);
        assert_eq!(f.users[1].scope, Scope::Full);
    }

    #[test]
    fn sample_projects_are_the_samples_own_list_of_demo_ids() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../fixtures/meranti-yard.json")).unwrap();
        let ids: Vec<&str> = fixture["SAMPLE_PROJECT_IDS"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(SAMPLE_PROJECTS, ids.as_slice());
        assert_eq!(SAMPLE_PROJECTS[0], "meranti-yard");
    }
}
