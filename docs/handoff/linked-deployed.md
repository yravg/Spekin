# Linked projects reaching Deployed (IMP-76 to IMP-83)

## Continue prompt (paste into any agent)

```
Repo yravg/Spekin. Continue "linked projects reaching Deployed" (cards IMP-76 to IMP-83).
Read first: AGENTS.md, docs/handoff/linked-deployed.md (this file), the card in docs/handoff/lanes/core.md,
and the spec docs/handoff/incoming/2026-12-11-claude-linked-projects-deployed.md on branch
claude/linked-projects-deployed-spec (PR #168). ADR docs/adr/0011-linked-repository-writeback.md (PR #174).
Tickets 01 to 07 are built and merged into feat/import-existing-project, and that branch is merged into main (cdf888c, 12 Dec): PRs #169 to #175, in order,
merge commits (#176, which drops the CI parity step, merged first). Check out feat/import-existing-project.
Next step: ticket 08 (screens) once its boards exist.
Checks that must pass: cargo fmt --all --check; cargo clippy --workspace --all-targets -- -D warnings;
cargo test --workspace; npm run check:contracts (commit packages/contracts/src/generated after cargo test);
npm run gate. Never push to main, never force push, do not merge without the lead.
```

## Status (12 Dec 2026)

| Ticket | Card | Branch | PR | State | Evidence |
|---|---|---|---|---|---|
| fmt | – | `feat/import-existing-project` | – | done | `f326ef9` "style: cargo fmt" (24 diffs, 4 files), pushed fast-forward on `4ab9ae7` |
| 01 Release list | IMP-76 | `lnk-01-releases` | #169 | merged | merge `d227dbe`; gate exit 0; CI green |
| 02 Stage move | IMP-77 | `lnk-02-stage` | #170 | merged | merge `e9a943f`; gate exit 0; CI green |
| 03 Live check | IMP-78 | `lnk-03-live` | #171 | merged | merge `c561680`; gate exit 0; CI green |
| 04 Override | IMP-79 | `lnk-04-override` | #172 | merged | merge `424a209`; gate exit 0; CI green |
| 05 Summary | IMP-80 | `lnk-05-summary` | #173 | merged | merge `d58f35d`; gate exit 0; CI green |
| 06 Safe push + ADR 0011 | IMP-81 | `lnk-06-push` | #174 | merged | merge `4f30c41`; gate exit 0; CI green; ADR 0011 `accepted` |
| 07 Relink | IMP-82 | `lnk-07-relink` | #175 | merged | merge commit of PR #175 (merge, not squash); gate exit 0; CI green; owner rulings of 12 Dec built (plain folders and old links accepted) |
| 08 Screens | IMP-83 | `s59-linked-project` | – | blocked | board S59 drawn 12 Dec (stages, a file, Deployment summary and releases, push confirm, folder not found; F626 to F635), waiting for the owner's approval; home-page cards, Recent and the link dialog are built (see `live-demos-link.md`) |

All seven merged on 12 Dec 2026 with the owner's approval, each once green. The CI parity step was dropped first by PR #176 (`186e5d9`), because ADR 0010 removed the engine it compared against.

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

None for tickets 01 to 07. ADR 0011 is `accepted` (merged with #174).

## Known failures and not checked

- Not tried: real SSH/HTTPS remotes and credentials, a real public site or HTTPS certificate, shallow clones for Relink, git versions other than macOS's and the CI runner's.
- The web runtime list `AUDIT_ACTIONS` in `apps/web/src/data/api.ts` lacks `stage_move` (and `export`). That is left for ticket 08.

## Not built here

Any screen (ticket 08, waiting for boards), background site checks, more than one site, deploying, and creating remote branches or setting upstreams.

## How to run the tests for this work

```sh
cargo test -p spekin-core --lib linked
cargo test -p spekin-server --test links_deployed   # needs git on PATH; makes its own repos in temp dirs
```
