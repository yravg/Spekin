//! OD-A3: a real run settles with the tokens its agent reports, and its open holds can be listed.

use spekin_core::{
    Ledger, LedgerCaps, LedgerError, ReservationStatus, RunTokens, estimate, usage_credits,
};

fn caps() -> LedgerCaps {
    LedgerCaps {
        per_run: 60,
        project: 5000,
        person: 5000,
        concurrency: 2,
    }
}

fn tokens(input_tokens: u32, output_tokens: u32) -> RunTokens {
    RunTokens {
        input_tokens,
        output_tokens,
    }
}

#[test]
fn one_credit_per_thousand_tokens_rounded_up_and_never_above_the_hold() {
    assert_eq!(usage_credits(tokens(0, 0), 36), 0);
    assert_eq!(usage_credits(tokens(1, 0), 36), 1);
    assert_eq!(usage_credits(tokens(600, 400), 36), 1);
    assert_eq!(usage_credits(tokens(600, 401), 36), 2);
    assert_eq!(usage_credits(tokens(12_000, 3_000), 36), 15);
    assert_eq!(usage_credits(tokens(400_000, 20_000), 36), 36);
    assert_eq!(usage_credits(tokens(u32::MAX, u32::MAX), 36), 36);
}

#[test]
fn open_holds_are_listed_until_the_run_is_settled_with_its_tokens() {
    let mut ledger = Ledger::new(caps());
    let est = estimate(18, 30, 36).unwrap();
    ledger.reserve("run-a", "local", "k-a", &est).unwrap();
    ledger.reserve("run-b", "local", "k-b", &est).unwrap();
    let open: Vec<String> = ledger
        .active_reservations()
        .into_iter()
        .map(|r| r.run_id)
        .collect();
    assert_eq!(open, ["run-a", "run-b"]);

    let settled = ledger.settle_usage("run-a", tokens(2_000, 500)).unwrap();
    assert_eq!((settled.charged, settled.refunded), (3, 33));
    assert_eq!(ledger.project_usage().used, 3);
    let open = ledger.active_reservations();
    assert_eq!(open.len(), 1);
    assert_eq!(open[0].run_id, "run-b");
    assert_eq!(open[0].status, ReservationStatus::Active);
}

#[test]
fn settling_usage_for_a_run_with_no_hold_is_refused() {
    let mut ledger = Ledger::new(caps());
    assert_eq!(
        ledger.settle_usage("nobody", tokens(1, 1)),
        Err(LedgerError::NoReservation {
            run_id: "nobody".into()
        })
    );
}
