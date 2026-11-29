//! Spekin cloud rules (card OD-C8): the parts of "our version of OpenDesign's cloud" that are
//! business rules, not IO. The service (`crates/spekin-cloud`) and the CLI shim
//! (`crates/spekin-vela`) call these.
//!
//! - Device authorization (RFC 8628 shape, the flow OpenDesign's daemon drives through `vela login`):
//!   user codes, their normal form, and the pending -> approved / denied / expired state machine.
//!   Clocks are passed in, so every transition is testable.
//! - Accounts: what an email and a password must look like before the service hashes it.
//! - Wallet: the credits balance OpenDesign shows (`balanceUsd`, a decimal string), answered from
//!   Spekin's credit [`Ledger`]. Phase 1: every account starts with [`STARTING_CREDITS`] and no run
//!   spends them yet, so the balance is that fixed starting amount.

use crate::ledger::{Ledger, LedgerCaps};

/// Letters a person can read back without confusion (no vowels, no 0/O, 1/I): RFC 8628 section 6.1.
pub const USER_CODE_ALPHABET: &[u8; 20] = b"BCDFGHJKLMNPQRSTVWXZ";
/// Characters in a user code, shown as two groups of four: `WDJB-MJHT`.
pub const USER_CODE_LEN: usize = 8;
/// How long a device authorization waits for the person (OpenDesign's web polls for 16 minutes).
pub const DEVICE_CODE_TTL_MS: u64 = 15 * 60 * 1000;
/// Seconds the CLI waits between outcome polls.
pub const DEVICE_POLL_INTERVAL_S: u64 = 2;
/// Credits on a new account (phase 1: a fixed starting balance).
pub const STARTING_CREDITS: u32 = 1000;
/// Credits per US dollar, so 1000 credits read as "10.00".
pub const CREDITS_PER_USD: u32 = 100;
/// Shortest password the activation page accepts.
pub const MIN_PASSWORD_LEN: usize = 10;

/// A user code from random bytes: each byte picks one letter of [`USER_CODE_ALPHABET`].
/// `256 % 20 != 0` gives a tiny bias, which is fine for a short-lived code that is also
/// bound to a secret device code.
pub fn user_code_from_bytes(bytes: &[u8; USER_CODE_LEN]) -> String {
    let letters: String = bytes
        .iter()
        .map(|b| USER_CODE_ALPHABET[usize::from(*b) % USER_CODE_ALPHABET.len()] as char)
        .collect();
    format!("{}-{}", &letters[..4], &letters[4..])
}

/// The normal form of what a person typed: upper case, spaces and dashes dropped, then `XXXX-XXXX`.
/// `None` when it cannot be a user code.
pub fn normalize_user_code(input: &str) -> Option<String> {
    let letters: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if letters.len() != USER_CODE_LEN || !letters.bytes().all(|b| USER_CODE_ALPHABET.contains(&b)) {
        return None;
    }
    Some(format!("{}-{}", &letters[..4], &letters[4..]))
}

/// Where a device authorization stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceAuthState {
    Pending,
    Approved {
        account_id: String,
    },
    Denied,
    /// Credentials were handed to the CLI once; the device code cannot be used again.
    Consumed,
}

/// What the CLI's outcome poll gets back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceOutcome {
    Pending,
    Approved {
        account_id: String,
    },
    Denied,
    Expired,
    /// The device code was already exchanged.
    AlreadyUsed,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DeviceAuthError {
    #[error("this code has expired; start the sign-in again from the app")]
    Expired,
    #[error("this code was already used")]
    NotPending,
}

/// One device authorization: created by `vela login`, approved on the activation page,
/// exchanged once for credentials.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceAuth {
    pub id: String,
    pub user_code: String,
    pub created_at_ms: u64,
    pub expires_at_ms: u64,
    pub state: DeviceAuthState,
}

impl DeviceAuth {
    pub fn new(id: String, user_code: String, now_ms: u64) -> Self {
        Self {
            id,
            user_code,
            created_at_ms: now_ms,
            expires_at_ms: now_ms.saturating_add(DEVICE_CODE_TTL_MS),
            state: DeviceAuthState::Pending,
        }
    }

    pub fn is_expired(&self, now_ms: u64) -> bool {
        now_ms >= self.expires_at_ms
    }

    /// The person signed in on the activation page and approved this device.
    pub fn approve(&mut self, account_id: &str, now_ms: u64) -> Result<(), DeviceAuthError> {
        self.decide(now_ms)?;
        self.state = DeviceAuthState::Approved {
            account_id: account_id.to_string(),
        };
        Ok(())
    }

    /// The person said "this was not me".
    pub fn deny(&mut self, now_ms: u64) -> Result<(), DeviceAuthError> {
        self.decide(now_ms)?;
        self.state = DeviceAuthState::Denied;
        Ok(())
    }

    fn decide(&self, now_ms: u64) -> Result<(), DeviceAuthError> {
        if self.state != DeviceAuthState::Pending {
            return Err(DeviceAuthError::NotPending);
        }
        if self.is_expired(now_ms) {
            return Err(DeviceAuthError::Expired);
        }
        Ok(())
    }

    /// The CLI polls. An approved authorization is handed out once and then becomes `Consumed`.
    pub fn poll(&mut self, now_ms: u64) -> DeviceOutcome {
        match &self.state {
            DeviceAuthState::Consumed => DeviceOutcome::AlreadyUsed,
            DeviceAuthState::Denied => DeviceOutcome::Denied,
            DeviceAuthState::Approved { account_id } => {
                let account_id = account_id.clone();
                self.state = DeviceAuthState::Consumed;
                DeviceOutcome::Approved { account_id }
            }
            DeviceAuthState::Pending if self.is_expired(now_ms) => DeviceOutcome::Expired,
            DeviceAuthState::Pending => DeviceOutcome::Pending,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AccountError {
    #[error("enter an email address like name@example.com")]
    BadEmail,
    #[error("the password needs at least {MIN_PASSWORD_LEN} characters")]
    ShortPassword,
    #[error("the name is too long (80 characters at most)")]
    LongName,
}

/// The normal form of an email: trimmed, lower case. Refuses anything without one `@`, a dot in
/// the domain, spaces or control characters.
pub fn normalize_email(input: &str) -> Result<String, AccountError> {
    let email = input.trim().to_ascii_lowercase();
    let Some((local, domain)) = email.split_once('@') else {
        return Err(AccountError::BadEmail);
    };
    let ok = !local.is_empty()
        && email.len() <= 254
        && !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !email.chars().any(|c| c.is_whitespace() || c.is_control());
    if ok {
        Ok(email)
    } else {
        Err(AccountError::BadEmail)
    }
}

pub fn check_password(password: &str) -> Result<(), AccountError> {
    if password.chars().count() < MIN_PASSWORD_LEN {
        return Err(AccountError::ShortPassword);
    }
    Ok(())
}

/// A display name: trimmed; empty means "none".
pub fn normalize_name(input: &str) -> Result<Option<String>, AccountError> {
    let name = input.trim();
    if name.chars().count() > 80 {
        return Err(AccountError::LongName);
    }
    Ok((!name.is_empty()).then(|| name.to_string()))
}

/// The ledger a new cloud account starts with: one person, a person cap of [`STARTING_CREDITS`].
pub fn starting_ledger() -> Ledger {
    Ledger::new(LedgerCaps {
        per_run: STARTING_CREDITS,
        project: STARTING_CREDITS,
        person: STARTING_CREDITS,
        concurrency: 2,
    })
}

/// The balance OpenDesign shows, from the ledger.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalletBalance {
    /// Credits the person can still spend (cap minus used and held).
    pub credits: u32,
    /// The same amount in US dollars as a decimal string with two places (`"10.00"`); OpenDesign
    /// refuses anything that does not match `^\d+(\.\d+)?$`.
    pub balance_usd: String,
}

pub fn wallet_balance(ledger: &Ledger, account_id: &str) -> WalletBalance {
    let credits = ledger.person_usage(account_id).left;
    WalletBalance {
        credits,
        balance_usd: credits_to_usd(credits),
    }
}

pub fn credits_to_usd(credits: u32) -> String {
    let cents = u64::from(credits) * 100 / u64::from(CREDITS_PER_USD);
    format!("{}.{:02}", cents / 100, cents % 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_codes_are_two_groups_of_four_readable_letters() {
        let code = user_code_from_bytes(&[0, 1, 2, 3, 19, 20, 255, 128]);
        assert_eq!(code, "BCDF-ZBTL");
        assert_eq!(normalize_user_code(&code).as_deref(), Some("BCDF-ZBTL"));
    }

    #[test]
    fn a_typed_code_is_normalised_or_refused() {
        assert_eq!(
            normalize_user_code(" bcdf zbtl ").as_deref(),
            Some("BCDF-ZBTL")
        );
        assert_eq!(
            normalize_user_code("bcdfzbtl").as_deref(),
            Some("BCDF-ZBTL")
        );
        assert_eq!(normalize_user_code("BCDF-ZBT"), None, "too short");
        assert_eq!(normalize_user_code("BCDF-ZBTLX"), None, "too long");
        assert_eq!(
            normalize_user_code("ABCD-EFGH"),
            None,
            "vowels are never in a code"
        );
        assert_eq!(
            normalize_user_code("BCD0-ZBTL"),
            None,
            "digits are never in a code"
        );
    }

    fn auth(now: u64) -> DeviceAuth {
        DeviceAuth::new("da_1".into(), "BCDF-ZBTL".into(), now)
    }

    #[test]
    fn pending_until_approved_then_handed_out_once() {
        let mut a = auth(1_000);
        assert_eq!(a.poll(2_000), DeviceOutcome::Pending);
        a.approve("acct_1", 3_000).unwrap();
        assert_eq!(
            a.poll(4_000),
            DeviceOutcome::Approved {
                account_id: "acct_1".into()
            }
        );
        assert_eq!(a.poll(5_000), DeviceOutcome::AlreadyUsed);
        assert_eq!(a.approve("acct_2", 6_000), Err(DeviceAuthError::NotPending));
    }

    #[test]
    fn a_code_expires_after_fifteen_minutes() {
        let mut a = auth(0);
        assert_eq!(a.poll(DEVICE_CODE_TTL_MS - 1), DeviceOutcome::Pending);
        assert_eq!(a.poll(DEVICE_CODE_TTL_MS), DeviceOutcome::Expired);
        assert_eq!(
            a.approve("acct_1", DEVICE_CODE_TTL_MS),
            Err(DeviceAuthError::Expired)
        );
    }

    #[test]
    fn a_denied_code_stays_denied() {
        let mut a = auth(0);
        a.deny(10).unwrap();
        assert_eq!(a.poll(20), DeviceOutcome::Denied);
        assert_eq!(a.approve("acct_1", 30), Err(DeviceAuthError::NotPending));
    }

    #[test]
    fn emails_passwords_and_names() {
        assert_eq!(
            normalize_email("  Ana.Fictional@Meranti-Yard.example ").unwrap(),
            "ana.fictional@meranti-yard.example"
        );
        for bad in [
            "",
            "ana",
            "ana@",
            "@x.example",
            "ana@x",
            "ana@.example",
            "ana@x.example.",
            "a na@x.example",
            "a@b@x.example",
        ] {
            assert_eq!(normalize_email(bad), Err(AccountError::BadEmail), "{bad:?}");
        }
        assert_eq!(check_password("short"), Err(AccountError::ShortPassword));
        assert!(check_password("ten chars!").is_ok());
        assert_eq!(normalize_name("  "), Ok(None));
        assert_eq!(normalize_name(" Ana ").unwrap().as_deref(), Some("Ana"));
        assert_eq!(normalize_name(&"x".repeat(81)), Err(AccountError::LongName));
    }

    #[test]
    fn a_new_account_has_the_fixed_starting_balance() {
        let ledger = starting_ledger();
        let w = wallet_balance(&ledger, "acct_1");
        assert_eq!(w.credits, STARTING_CREDITS);
        assert_eq!(w.balance_usd, "10.00");
    }

    #[test]
    fn credits_read_as_dollars_with_two_places() {
        assert_eq!(credits_to_usd(0), "0.00");
        assert_eq!(credits_to_usd(1), "0.01");
        assert_eq!(credits_to_usd(1234), "12.34");
        let re_ok = |s: &str| {
            s.split_once('.').is_some_and(|(a, b)| {
                !a.is_empty()
                    && a.bytes().all(|c| c.is_ascii_digit())
                    && b.bytes().all(|c| c.is_ascii_digit())
            })
        };
        assert!(re_ok(&credits_to_usd(u32::MAX)));
    }
}
