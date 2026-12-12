# Linked projects reaching Deployed (IMP-76 to IMP-83)

## Continue prompt (paste into any agent)

```
Repo yravg/Spekin. Continue "linked projects reaching Deployed" (cards IMP-76 to IMP-83).
Read first: AGENTS.md, docs/handoff/linked-deployed.md (this file), the card in docs/handoff/lanes/core.md,
and the spec docs/handoff/incoming/2026-12-11-claude-linked-projects-deployed.md on branch
claude/linked-projects-deployed-spec (PR #168). ADR docs/adr/0011-linked-repository-writeback.md (PR #174).
Tickets 01 to 07 are built: PRs #169 to #175, stacked in that order, every PR based on
feat/import-existing-project. Check out lnk-07-relink to have all of them.
Next step: the lead merges #176 (drops the CI parity step) into feat/import-existing-project, then reviews and
merges #169 → #175 in order (merge commits); then ticket 08 (screens) once its boards exist.
Checks that must pass: cargo fmt --all --check; cargo clippy --workspace --all-targets -- -D warnings;
cargo test --workspace; npm run check:contracts (commit packages/contracts/src/generated after cargo test);
npm run gate. Never push to main, never force push, do not merge without the lead.
```

## Status (12 Dec 2026)

| Ticket | Card | Branch | PR | State | Evidence |
|---|---|---|---|---|---|
| fmt | – | `feat/import-existing-project` | – | done | `f326ef9` "style: cargo fmt" (24 diffs, 4 files), pushed fast-forward on `4ab9ae7` |
| 01 Release list | IMP-76 | `lnk-01-releases` | #169 | done, part open | head `05185ba`; gate exit 0; CI web + state-gate pass, rust fails only the inherited parity step |
| 02 Stage move | IMP-77 | `lnk-02-stage` | #170 | done, part open | head `05ec05a`; gate exit 0; same CI picture |
| 03 Live check | IMP-78 | `lnk-03-live` | #171 | done, part open | head `9cbd3a6`; gate exit 0; same CI picture |
| 04 Override | IMP-79 | `lnk-04-override` | #172 | done, part open | head `83da12a`; gate exit 0; same CI picture |
| 05 Summary | IMP-80 | `lnk-05-summary` | #173 | done, part open | head `46520b1`; gate exit 0; same CI picture |
| 06 Safe push + ADR 0011 | IMP-81 | `lnk-06-push` | #174 | done, part open | head `7026e89`; gate exit 0; same CI picture; ADR 0011 `proposed`, the lead accepts on merge |
| 07 Relink | IMP-82 | `lnk-07-relink` | #175 | done | owner rulings of 12 Dec built (plain folders and old links accepted); see PR #175 for the head and checks |
| 08 Screens | IMP-83 | – | – | blocked | needs boards: Deployed view (summary, Released, Live), folder banner, push prompt |

"Part open" for #169 to #174 means only this: the CI `rust` job's step "Parity gate (ported API groups)" fails on the base branch itself (`tools/parity/*.mjs` import `daemonEnv`, which the ADR 0010 revert `d58d1ab` removed). Owner decision (12 Dec 2026): drop the step, because ADR 0010 removed the engine it compares against. That is PR #176, based on `feat/import-existing-project`; the `rust` job goes green on #169 to #175 once #176 merges. Every other CI step passes.

## API added (all under `/api/links/{id}`, Rust only)

| Route | Ticket | What |
|---|---|---|
| `GET releases` | 01 | `vX.Y` / `vX.Y.Z` tags, newest version first, with commit, date, notes |
| `GET` (detail) and `POST /api/links` (refresh) | 02 | Run the forward-only move into `deploy` (one `stage_move` audit entry) |
| `POST live/check` | 03 | One request, no redirect, 10 s timeout: up (≤ 3 s), slow, down, not_set |
| `PUT` / `DELETE live/override` | 04 | Owner's status, kept until cleared |
| `GET summary` | 05 | Site status (with the override flag), latest release, last push, uncommitted changes |
| `POST git/push` | 06 | Takes `{branch, ahead}`, pushes the current branch to its own upstream only, never forced |
| `POST relink` | 07 | New folder, same repository (shared root commit), keeps the id and history |

## Owner rulings used

- The spec's decisions, which the owner accepted on 12 Dec 2026.
- Open question 3: a detected site address (`homepage` or `CNAME`) fills `url` only while the owner has not set one. The owner's address always wins.
- Open question 4: "last push" is the commit time of the newest commit on the upstream (remote-tracking) branch. Spekin records no push time of its own.
- **Owner decisions of 12 Dec 2026 (after the first PRs):**
  - Parity gate: drop the CI step (ADR 0010 removed the engine it compares against). PR #176.
  - Relink: a plain folder (not a git repository) may be relinked. Relinking a repository's link to a plain folder keeps the repository it knew.
  - Relink: an old link that never recorded its repository accepts the new folder and records its repository. The `repo_unknown` refusal is gone. The only Relink refusal left is two known repositories with no root commit in common (`not_same_repo`).
  - Live check timeout: **10 seconds** (`LIVE_TIMEOUT` in `crates/spekin-server/src/linked.rs`). No answer within 10 s is `down`.
- Open question 2 (which lane owns linked-project files) is not settled. This work is filed in the core lane because every ticket is Rust only.

## Open decisions (recommendation first)

1. **ADR 0011:** `proposed`. The lead marks it accepted when #174 merges.

## Known failures and not checked

- The CI parity step, until #176 merges (above).
- Not tried: real SSH/HTTPS remotes and credentials, a real public site or HTTPS certificate, shallow clones for Relink, git versions other than macOS's and the CI runner's.
- The web runtime list `AUDIT_ACTIONS` in `apps/web/src/data/api.ts` lacks `stage_move` (and `export`). That is left for ticket 08.

## Not built here

Any screen (ticket 08, waiting for boards), background site checks, more than one site, deploying, and creating remote branches or setting upstreams.

## How to run the tests for this work

```sh
cargo test -p spekin-core --lib linked
cargo test -p spekin-server --test links_deployed   # needs git on PATH; makes its own repos in temp dirs
```
