//! OD-B12, for the parity tools only: reads one first turn as JSON on stdin and prints the OD Next
//! create OpenDesign's daemon would write for it (the rollout decision, the applied strategy
//! snapshot, the frozen task inputs and skills, the strategy task rows, the `202` answer's and the
//! run state's OD Next fields), or `{"refused": reason}`; with `"write": true` it also writes them
//! into the engine data folder it is given. `tools/parity/run-start-golden.mjs` and
//! `tools/e2e/live/od-b12.mjs` compare it with what the daemon wrote. The server never runs it.

use std::io::{Read, Write};
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) {
        let _ = writeln!(std::io::stderr(), "stdin: {e}");
        return ExitCode::FAILURE;
    }
    match spekin_server::od_next_create_json(&input) {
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
