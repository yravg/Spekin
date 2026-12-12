# Linked projects reaching Deployed (IMP-76 to IMP-83)

## Continue prompt (paste into any agent)

```
Repo yravg/Spekin. Continue "linked projects reaching Deployed" (cards IMP-76 to IMP-83).
Read first: AGENTS.md, docs/handoff/linked-deployed.md (this file), the card in docs/handoff/lanes/core.md,
and the spec docs/handoff/incoming/2026-12-11-claude-linked-projects-deployed.md on branch
claude/linked-projects-deployed-spec (PR #168).
The base branch is feat/import-existing-project. There is one PR per ticket, stacked in ticket order
(lnk-01-releases ... lnk-07-relink), and every PR's base is feat/import-existing-project.
Next step: the first row below that is not done.
Checks that must pass for each PR: cargo fmt --all --check; cargo clippy --workspace --all-targets -- -D warnings;
cargo test --workspace; npm run check:contracts (after cargo test, commit packages/contracts/src/generated);
npm run typecheck. Never push to main, never force push, do not merge.
```

## Status

| Ticket | Card | Branch | PR | State | Evidence |
|---|---|---|---|---|---|
| 01 Release list | IMP-76 | `lnk-01-releases` | – | open | – |
| 02 Stage move | IMP-77 | `lnk-02-stage` | – | open | – |
| 03 Live check | IMP-78 | `lnk-03-live` | – | open | – |
| 04 Override | IMP-79 | `lnk-04-override` | – | open | – |
| 05 Summary | IMP-80 | `lnk-05-summary` | – | open | – |
| 06 Safe push + ADR 0011 | IMP-81 | `lnk-06-push` | – | open | – |
| 07 Relink | IMP-82 | `lnk-07-relink` | – | open | – |
| 08 Screens | IMP-83 | – | – | blocked (needs boards) | – |

## Owner rulings used

- The spec's decisions, which the owner accepted on 12 Dec 2026.
- Open question 3: a detected site address (`homepage` or `CNAME`) fills `url` only while the owner has not set one. The owner's address always wins.
- Open question 4: "last push" is the commit time of the newest commit on the upstream (remote-tracking) branch. Spekin records no push time of its own.
- Open question 2 (which lane owns linked-project files) is not settled. This work is filed in the core lane because every ticket is Rust only.

## Not built here

Any screen (ticket 08, waiting for boards), background site checks, more than one site, deploying, and creating remote branches or setting upstreams.
