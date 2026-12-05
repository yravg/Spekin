//! OD-B11, for the parity tools only: reads one first turn as JSON on stdin and prints the OD Next
//! request bundle OpenDesign's daemon would send for it, with its `promptTelemetry` and
//! `promptCache`, as JSON (or `{"refused": reason}`). `tools/parity/run-start-golden.mjs` and
//! `tools/e2e/live/od-b11.mjs` compare it with what the daemon sent. The server never runs it.

use std::io::{Read, Write};
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) {
        let _ = writeln!(std::io::stderr(), "stdin: {e}");
        return ExitCode::FAILURE;
    }
    match spekin_server::od_next_prompt_json(&input) {
        Ok(out) => {
            let mut stdout = std::io::stdout().lock();
            if stdout
                .write_all(out.as_bytes())
                .and_then(|()| stdout.flush())
                .is_err()
            {
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Err(e) => {
            let _ = writeln!(std::io::stderr(), "{e}");
            ExitCode::FAILURE
        }
    }
}
