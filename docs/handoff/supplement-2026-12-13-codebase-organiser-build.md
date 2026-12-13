# Supplement, 13 Dec 2026: Codebase organiser built (S64, Item 75)

Enrico approved board S64 and the build with the board's five recommendations (Organise tab beside
Overview | Files; clean git tree before Apply; one local commit, never a push without the S59 confirm;
the detected test/build gate shown read-only before approval; per-row selection with
"Exclude failing move & re-plan"). This supplement records the build. The drawn board and its
questions stay in [supplement-2026-12-13-codebase-organiser-board.md](supplement-2026-12-13-codebase-organiser-board.md).

## Continue prompt

```text
Repo: yravg/Spekin, branch: main.
Read first: AGENTS.md, then docs/handoff/supplement-2026-12-13-codebase-organiser-build.md.
State: S64 Codebase organiser is built, on main and live. Rust: crates/spekin-core/src/organise.rs (pure rules),
crates/spekin-server/src/organise.rs (routes, apply run, rollback). UI: apps/web/src/organise/ (self-contained),
hosted by the S59 shell (apps/web/src/linked/LinkedProjectScreen.tsx) on ?tab=organise.
Next step: when item 91 (one shared stage layout) lands, move <OrganiseView> into that layout as it is (it draws
its own .org-work and .sp-insp and talks to the shell only through props). No other S64 work is open.
Checks that must pass: npm run gate; cargo test --release; cargo clippy --release --all-targets -- -D warnings;
npm run harness -- S64 (5/5) and S59 (5/5) with npm run dev; the shared yravg-extensions canvas check.
```

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Rust scan route (read-only) | done | `POST /api/links/{id}/organise/scan`; `crates/spekin-server/tests/organise.rs::scan_is_read_only_and_proposes_a_concrete_plan` (HEAD and `git status` identical before and after; `.claude/worktrees` and `node_modules` not read) |
| Rust apply run (move, imports, gate, commit) | done | `POST /api/links/{id}/organise/apply`, polled with `GET` on the same path; test `apply_moves_rewrites_imports_runs_the_gate_and_commits_locally` (git mv kept as a rename, import rewritten, `npm test` ran, one commit "refactor: organise modules per mattpo-mode", tree clean, no remote) |
| Automatic rollback | done | tests `a_failing_gate_rolls_back_to_the_base_commit` (same HEAD, same status, old path back, suspect move named) and `cancel_during_the_gate_rolls_back` |
| Refusals | done | test `a_dirty_tree_a_stale_base_and_unplanned_moves_are_refused`: `dirty_tree` (409, uncommitted edit untouched), `stale_plan` (409), `move_not_in_plan` (409), empty selection (400), unknown link (404) |
| Diff and revert of the organiser commit | done | `GET …/organise/diff?commit=` (hex id only, 400 otherwise), `POST …/organise/revert` (newest commit, organiser's own message, clean tree) |
| Pure rules (audit, plan, rewrite, gate detection) | done | `crates/spekin-core/src/organise.rs`, 10 unit tests |
| UI: Organise tab, all 5 states | done | `apps/web/src/organise/` (`OrganiseView.tsx`, `organise-source.ts`, `organise-text.ts`, `organise-sample.ts`), 11 vitest tests in `organise.test.tsx` |
| State gate S64 | done | `npm run harness -- S64`: 5/5 PASS (0.18–0.20 % pixels); S59 5/5, S58 6/6 after the S59 board change |
| Shared yravg canvas check | done | see Verification below |
| Live proof | done, part open | 1440: apply, rollback, push confirm, real-folder scan, 0 errors, 0 overflow. 390: overflow from the S59 shell (item 91) |

### Commits (on main; live at `1e04889`)

- `d8cfbe3` feat(S64): Rust organiser scan, apply, cancel, diff and revert for linked folders
- `d792e53` feat(S64): Organise tab in the linked workspace, all five board states
- `a9245d4` design(S59,S64): S59 board draws the Organise tab beside Files; S64 shared-check scene
- `894079f` docs(S64): AGENTS.md and this supplement; `08a45bc` canvas rebuild after the rebase on items 91 and 92
- `1e04889` fix(S64): no run answers null instead of 404 (no console error); read node --test counts

## How it works

- **Scan (read-only).** Lists the folder through git (`ls-files --cached --others --exclude-standard`, so
  `.gitignore` holds), drops `.git`, `node_modules`, `target`, `.claude` (agent worktrees), `.worktrees`, `dist`,
  `build`, `coverage` and other build output, reads JavaScript/TypeScript files and root config files up to
  512 KB, and runs `plan_organise`. The standard is `/mattpo-mode` codebase design:
  - tests detached in a top-level `tests/` folder go beside the one source file with the same name (co-locate);
  - a folder with 10+ loose code files is a flat dump; a name group of 3+ files in it becomes its own module folder;
  - generic helpers (`helper`, `utils`, `misc`, …) loose in a busy folder move into that folder's `core/`;
  - shallow re-export-only wrappers and import cycles between sibling modules are reported (never moved).
  Each move lists the import specifiers it rewrites and a risk (`high` when a root config file names the path).
  Only tracked JS/TS files move. Score: 100 minus capped penalties per finding.
- **Gate detection.** Root `package.json` `scripts.test` → `npm test`, `scripts.build` → `npm run build`;
  root `Cargo.toml` → `cargo test`. Shown read-only in the plan footer before approval. No gate, no Apply.
- **Apply** (only the approved subset, only on a clean tree at the plan's base commit, on a branch):
  1. `git mv` each move; 2. rewrite relative imports (`import`, `export … from`, `import()`, `require()`,
  `vi.mock()`/`jest.mock()`), keeping each specifier's style (extension, index, `.js` for `.ts`), then check no
  import that resolved before is broken; 3. run the gate with `CI=1` (15 min cap); 4. one local commit.
  Any failure or Cancel: `git reset --hard <base>` and `git clean -fd`. Never pushes; Push to origin opens the
  S59 push confirm (ADR 0011 guard).
- **UI module boundary (item 91).** `OrganiseView` renders its own `.org-work` and `.sp-insp` and takes
  `linkId`, `name`, `path`, `source`, `inspector`, `onOpenFiles`, `onPush`, `onReadiness`, `onStatus`,
  `onChanged`. The shell only adds the tab, the S64 screen number, the organiser rules rail box, and uses
  `onStatus` for the tab pill and git chip. Sample mode switches: `?sim=organise-clean`, `?sim=organise-fail`,
  `?sim=organise-hold`.
- **Board changes (owner-approved).** S64 plan footer now shows the detected gate (recommendation 4); S59 board
  draws the Organise tab beside Files (recommendation 1).

## Verification

- `npm run gate`: exit 0 (vitest 76 files, 692 tests; Rust fmt, clippy `-D warnings`, workspace tests; contracts current).
- `cargo test --release --workspace` and `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- `crates/spekin-server/tests/organise.rs`: 5/5; `spekin-core` organise unit tests: 10/10.
- State gate (`npm run dev`, then `node tools/harness/state-gate.mjs S64`): S64 5/5 (0.18 to 0.20 % pixels), S59 5/5, S58 6/6.
- Shared yravg-extensions canvas check: full run lock PASS (60 screens), 200/200 states PASS, 0 FAIL (83 SKIP, drawn-only boards); `--only S64` 5/5 (0.28 to 0.30 % pixels, 0 words missing).

## Live proof (live checkout at `1e04889`, http://127.0.0.1:5173)

Playwright, script kept outside the repo because it names local paths; every step can be repeated by hand.

- **Apply, 1440x900, throwaway linked folder** (made with `git init`, a test in `tests/`, `npm test` = `node --test`):
  the plan shows 1 move and the footer `gate npm test`; Approve leads to done: score 86 → 100, `1 / 1 pass`, one
  local commit "refactor: organise modules per mattpo-mode", the test moved with its import rewritten, tree clean,
  no remote. Push to origin (confirm)… opens the S59 push dialog; nothing was pushed.
- **Rollback, 1440x900, second throwaway folder** (a test that needs the old path): blocked state "Tests failed
  after moving files — rolled back automatically.", `1 test failed · aborted`; HEAD and `git status` identical to
  before; Exclude failing move & re-plan returns to the plan.
- **Real linked folder (Milestonium), scan and plan only, 1440x900 and 390x844:** score 71, 148 proposed moves,
  Apply off (15 uncommitted changes, and no gate at the repo root). HEAD and `git status` unchanged before and
  after. Apply was never pressed.
- Both throwaway links were unlinked (HTTP 200) and their folders removed.
- 0 page errors and 0 console errors on every page; 0 horizontal overflow at 1440.
- **390x844 overflows** (scrollWidth 898 to 1001). This is the S59 linked shell, not the organiser: the S59
  Overview and Files tabs measure 928 at 390 too, because the desktop top bar and rail do not fold, and the
  Organise work area gets 44 px. The phone layout of the linked shell belongs to item 91 (shared stage layout);
  this build was told not to restructure the shell.

## Open decisions

- None for S64. Item 91 decides where `OrganiseView` sits in the shared stage layout.

## Known limits and what was not checked

- The 390x844 overflow of the linked shell (see Live proof); open, for item 91.
- The gate is read from the repo root only. A project whose `package.json` sits in a subfolder (Milestonium)
  shows "no test or build gate found" and Apply stays off.

- Moves are proposed only for JS/TS files; Rust modules (`mod` paths) are reported, never moved.
- Path aliases (`@/x`, tsconfig `paths`) and string paths in code are not rewritten; the gate catches them and
  the run rolls back (proved by the failing-gate test).
- A gate process that spawns children: Cancel kills the direct child (`npm`); a grandchild may finish on its own.
- `git clean -fd` on rollback also removes untracked files the gate itself wrote (the tree was clean before).
- Apply was never run on Enrico's real Milestonium folder (scan and plan only, by instruction).
