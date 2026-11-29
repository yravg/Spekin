//! OD-A3: a real run settles with the tokens its agent reports, and its open holds can be listed.

use spekin_core::{
    Ledger, LedgerCaps, LedgerEntryKind, LedgerError, ModelSourceKind, OutsideUsage,
    ReservationStatus, RunTokens, estimate, usage_credits,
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

// --- OD-A3b (ADR 0005): a run on the user's own agent or key records tokens and charges nothing ---

const OUTSIDE: [ModelSourceKind; 2] = [ModelSourceKind::LocalCli, ModelSourceKind::ApiProvider];

#[test]
fn a_run_billed_elsewhere_holds_nothing_and_is_settled_at_zero_with_its_tokens() {
    for source in OUTSIDE {
        let mut ledger = Ledger::new(caps());
        let est = estimate(18, 30, 36).unwrap();
        let open = ledger
            .reserve_for(source, "run-a", "local", "k-a", &est)
            .unwrap();
        assert_eq!((open.reserved, open.source, open.tokens), (0, source, None));
        assert_eq!(ledger.project_usage().committed, 0);
        assert_eq!(ledger.project_usage().outside, None);
        assert_eq!(ledger.active_reservations(), vec![open]);
        assert!(ledger.entries().is_empty(), "no hold, so no reserve entry");

        let settled = ledger.settle_usage("run-a", tokens(8, 15_096)).unwrap();
        assert_eq!(
            (settled.reserved, settled.charged, settled.refunded),
            (0, 0, 0)
        );
        assert_eq!(settled.source, source);
        assert_eq!(settled.tokens, Some(tokens(8, 15_096)));

        let usage = ledger.project_usage();
        assert_eq!((usage.used, usage.committed, usage.left), (0, 0, 5000));
        assert_eq!(
            usage.outside,
            Some(OutsideUsage {
                runs: 1,
                input_tokens: 8,
                output_tokens: 15_096
            })
        );
        assert_eq!(ledger.person_usage("local").used, 0);
        assert_eq!(ledger.entries().len(), 1);
        let entry = &ledger.entries()[0];
        assert_eq!(
            (entry.kind, entry.credits, entry.source, entry.tokens),
            (LedgerEntryKind::Settle, 0, source, Some(tokens(8, 15_096)))
        );
        assert!(ledger.active_reservations().is_empty());
    }
}

#[test]
fn caps_never_refuse_a_run_billed_elsewhere_and_it_takes_no_hosted_slot() {
    let mut full = Ledger::new(LedgerCaps {
        per_run: 0,
        project: 0,
        person: 0,
        concurrency: 0,
    });
    let est = estimate(18, 30, 36).unwrap();
    full.reserve_for(ModelSourceKind::LocalCli, "run-a", "local", "k-a", &est)
        .unwrap();

    let mut ledger = Ledger::new(LedgerCaps {
        concurrency: 1,
        ..caps()
    });
    for run in ["run-a", "run-b", "run-c"] {
        ledger
            .reserve_for(ModelSourceKind::LocalCli, run, "local", run, &est)
            .unwrap();
    }
    ledger.reserve("hosted", "local", "k-h", &est).unwrap();
}

#[test]
fn a_run_billed_elsewhere_can_never_be_charged() {
    let mut ledger = Ledger::new(caps());
    let est = estimate(18, 30, 36).unwrap();
    ledger
        .reserve_for(ModelSourceKind::LocalCli, "run-a", "local", "k-a", &est)
        .unwrap();
    assert_eq!(
        ledger.settle("run-a", 1),
        Err(LedgerError::ActualExceedsReserve {
            run_id: "run-a".into(),
            actual: 1,
            reserved: 0
        })
    );
    assert_eq!(ledger.settle("run-a", 0).unwrap().charged, 0);
    assert_eq!(
        ledger
            .project_usage()
            .outside
            .map(|o| (o.runs, o.input_tokens)),
        Some((1, 0))
    );
}

#[test]
fn retries_keep_the_first_record_and_a_run_cannot_change_its_source() {
    let mut ledger = Ledger::new(caps());
    let est = estimate(18, 30, 36).unwrap();
    let first = ledger
        .reserve_for(ModelSourceKind::LocalCli, "run-a", "local", "k-a", &est)
        .unwrap();
    assert_eq!(
        ledger.reserve_for(ModelSourceKind::LocalCli, "run-a", "local", "k-a", &est),
        Ok(first)
    );
    assert_eq!(
        ledger.reserve("run-a", "local", "k-a", &est),
        Err(LedgerError::DuplicateRun {
            run_id: "run-a".into()
        })
    );
    ledger.settle_usage("run-a", tokens(10, 20)).unwrap();
    let again = ledger.settle_usage("run-a", tokens(99, 99)).unwrap();
    assert_eq!(again.tokens, Some(tokens(10, 20)));
    assert_eq!(ledger.entries().len(), 1);
}

#[test]
fn a_hosted_run_still_holds_charges_and_records_its_tokens() {
    let mut ledger = Ledger::new(caps());
    let est = estimate(18, 30, 36).unwrap();
    let open = ledger.reserve("run-a", "local", "k-a", &est).unwrap();
    assert_eq!((open.reserved, open.source), (36, ModelSourceKind::Hosted));
    let settled = ledger.settle_usage("run-a", tokens(2_000, 500)).unwrap();
    assert_eq!((settled.charged, settled.refunded), (3, 33));
    assert_eq!(settled.tokens, Some(tokens(2_000, 500)));
    assert_eq!(ledger.project_usage().outside, None);
}

#[test]
fn a_ledger_saved_before_sources_existed_reads_as_hosted() {
    let mut ledger = Ledger::new(caps());
    let est = estimate(18, 30, 36).unwrap();
    ledger.reserve("run-a", "local", "k-a", &est).unwrap();
    let mut saved = serde_json::to_value(&ledger).unwrap();
    for pointer in ["/reservations/run-a", "/entries/0"] {
        let record = saved.pointer_mut(pointer).unwrap().as_object_mut().unwrap();
        record.remove("source");
        record.remove("tokens");
    }
    let read: Ledger = serde_json::from_value(saved).unwrap();
    assert_eq!(read.entries()[0].source, ModelSourceKind::Hosted);
    assert_eq!(
        read.active_reservations()[0].source,
        ModelSourceKind::Hosted
    );
}
