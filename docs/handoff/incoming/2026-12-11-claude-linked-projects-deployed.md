Source: Claude (mattpo-mode, Spec and tickets playbook), from the owner's grilling session of 11 Dec 2026
Received: 2026-12-11
Status: new
Affects: linked projects (Hermes backend on `feat/import-existing-project`, not yet on origin), the `deploy` stage, a new Deployed view (no board yet), GLOSSARY, a repository-writeback ADR

# Linked projects: reaching Deployed, and the Deployed view

Every product decision below is the owner's own answer from the grilling session of 11 Dec 2026. Nothing here is accepted into the living spec until the lead triages it (incoming/README.md).

## Problem Statement

The owner already has projects that live in their own folders and git repos. Spekin can now link one in place (Hermes's backend), but it cannot yet tell when that project has shipped, show what was released and whether the site is up, or push its commits safely. The owner wants Spekin to follow a linked project all the way to Deployed without copying it and without a deploy button.

## Solution

A linked project moves into the Deployed stage by itself when its repo gets a version tag. Its Deployed view shows a short status summary on top and two tabs under it: Released (every release tag) and Live (one site address, checked only when the owner opens the tab). If the project folder has gone, Spekin says so with a Relink button. Spekin commits freely but pushes only the current branch to its own upstream, never by force, and only after the owner confirms a prompt that names the branch and the number of commits.

## User Stories

1. As the owner, I want to link an existing folder or repo in place, so that Spekin never copies or moves my project.
2. As the owner, I want the word "Linked project" used everywhere, so that nobody thinks the project was imported.
3. As the owner, I want a "folder not found" banner when the linked folder is missing, so that I know why the project is not updating.
4. As the owner, I want a Relink button on that banner, so that I can point Spekin at the folder's new location.
5. As the owner, I want Spekin not to search my disk for a missing folder, so that it never reads places I did not choose.
6. As the owner, I want Spekin to commit to the linked repo freely, so that work is saved without asking me each time.
7. As the owner, I want a push to go only from the current branch to that branch's own upstream, so that nothing lands on a branch I did not pick.
8. As the owner, I want Spekin never to force push, so that remote history is never rewritten.
9. As the owner, I want a confirm prompt before every push that shows the branch and how many commits will go, so that I know exactly what leaves my machine.
10. As the owner, I want a project with no upstream branch to say so instead of pushing, so that Spekin never creates remote branches on its own.
11. As the owner, I want the project to move into Deployed by itself when a release tag appears, so that I never have to set the stage by hand.
12. As the owner, I want only tags shaped like vX.Y or vX.Y.Z to count as releases, so that other tags never move the stage.
13. As the owner, I want the move into Deployed to be forward only, so that a deleted tag or a failing site never moves the project back.
14. As the owner, I want a live site with no release tag to leave the stage where it is, so that "Deployed" always means "released".
15. As the owner, I want a status summary on top of the Deployed view with site status, latest release, last push and uncommitted changes, so that I see the state at a glance.
16. As the owner, I want a Released tab listing every release tag newest first, so that I can see the project's release history.
17. As the owner, I want each release to show its date, commit and notes, so that I know what went out and when.
18. As the owner, I want a Live tab with one site address per project, so that the view stays simple.
19. As the owner, I want to set that site address once myself, so that Spekin never guesses it.
20. As the owner, I want the Live tab to show up, down or slow, so that I know whether the site works.
21. As the owner, I want a response slower than 3 seconds to count as slow, so that "slow" means the same thing every time.
22. As the owner, I want the response time and the last checked time shown, so that I can tell how fresh the result is.
23. As the owner, I want the site checked only when I open the Live tab, so that Spekin makes no background requests.
24. As the owner, I want to override the site status by hand, so that I can mark a site I know is up or down.
25. As the owner, I want my override to stay until I clear it, with a badge, so that I always see that the status is mine and not measured.
26. As the owner, I want a missing site address to show as "not set" and not as down, so that an unset address never reads as an outage.

## Implementation Decisions

- **Glossary (proposed hunk, not written):** "Linked project: a project whose files stay in the owner's own folder or git repo and are used in place, never copied. Not 'imported'." and "Release: a git tag on a linked project shaped vX.Y or vX.Y.Z." and "Live site: the one web address the owner set for a linked project."
- **Stage mapping (open, see Open questions 1):** this spec reads "Deployed" as the existing `deploy` stage (header label "Deployment") being the project's current stage. No new stage id.
- **Rust core owns the rules (house rule 6):** release-tag parsing and ordering, the forward-only stage move, the slow threshold, the override, the push guard (current branch, own upstream, never force, commit count) and the folder-missing state are core functions with unit tests. The server exposes them as API routes. The TS contracts are generated from the Rust types, as today.
- **Release tags:** a tag counts only if the whole name matches `v<int>.<int>` or `v<int>.<int>.<int>`. Order newest first by semantic version, ties by tag date. Notes come from an annotated tag's message; a lightweight tag has empty notes.
- **Stage move:** evaluated when the project is opened or refreshed. If at least one release exists and the current stage is before `deploy`, the stage becomes `deploy` and one audit entry is written. The move never goes backwards, and nothing else moves the stage into `deploy` automatically.
- **Live check:** one request to the stored address when the Live tab opens (and on an explicit re-check). Result: up (2xx/3xx within 3 s), slow (2xx/3xx after 3 s), down (error, timeout or 4xx/5xx), plus response time and checked-at. The address is stored per project, set by the owner. No background timer.
- **Override:** stored per project with the status the owner chose. While set, it is what the summary and Live tab show, marked as an override, and the last measured result is still kept. It stays until the owner clears it.
- **Push guard:** pushes `HEAD`'s branch to its configured upstream only. No upstream means no push and a clear reason. The confirm payload is the branch name, the upstream name and the count of commits ahead. Never `--force` or `--force-with-lease`.
- **Folder missing:** if the linked path no longer exists, the project reads as "folder not found" and every repo read returns that state instead of an error. Relink takes a new path chosen by the owner and keeps the project's id and history.
- **Writeback needs an ADR:** ROADMAP says repository writeback needs its own ADR and owner approval. The owner approved the git behaviour above on 11 Dec 2026; the lead records it as an ADR before slice 06 merges.

## Testing Decisions

- Test external behaviour at the core seam: given a fixture git repo (made in a temp dir by the test), assert the release list, the stage after a refresh, the push guard's answer and the folder-missing state. No mocks of git internals.
- Live check tests use a local test server that answers fast, slow (> 3 s via a short injected clock or delay) and with errors.
- API routes get one test each against the same fixtures, like the existing route tests in spekin-server.
- No UI tests until a board exists (house rule 2).
- Prior art: the core's existing unit tests and the server's route tests.

## Out of Scope

- Any screen. There is no board for the Deployed view, the folder banner or the push prompt, and house rule 2 says build the same as drawn. These wait for boards.
- Background or scheduled site checks.
- More than one site per project.
- Deploying anything. Spekin reads releases; it does not make them.
- Creating remote branches or setting upstreams.

## Further Notes

The backend this builds on (Hermes, commits `f0ff459` and `82d14c3` on `feat/import-existing-project`) is not on origin yet. The tickets below assume its linked-project record (id, path, repo) exists; their seams may need renaming to match it once it is pushed.

## Open questions for the lead

1. Is "Deployed" the existing `deploy` stage, or a separate linked-project lifecycle in Hermes's backend? This spec assumes the `deploy` stage.
2. Which lane owns linked-project files (core.md / ui.md)?

## Tickets (proposed, local)

Each ticket is a vertical slice from git fixture to API route. The screen part of every slice is blocked on a board.

### 01: Release list from a linked project's tags
**What to build:** the API returns every release tag of a linked project, newest first, with date, commit and notes.
**Blocked by:** Hermes backend on origin.
- [ ] Only vX.Y and vX.Y.Z tags count; v1.2-beta, release-1 and 1.2.3 do not.
- [ ] Order is newest version first.
- [ ] Annotated tag notes come through; lightweight tags have empty notes.

### 02: Automatic, forward-only move into Deployed
**What to build:** opening or refreshing a linked project with at least one release moves it into the `deploy` stage, once, and never back.
**Blocked by:** 01.
- [ ] No release: the stage is unchanged.
- [ ] First release: the stage becomes `deploy` with one audit entry.
- [ ] Deleting the tag afterwards does not move the stage back.

### 03: Live site address and on-demand check
**What to build:** the owner sets one site address per project; a check returns up, slow (> 3 s) or down, the response time and the checked time.
**Blocked by:** Hermes backend on origin.
- [ ] No address: the status is "not set", not down.
- [ ] 3 s or less: up. Over 3 s: slow. Error or 4xx/5xx: down.
- [ ] No check runs unless asked.

### 04: Manual site status override
**What to build:** the owner overrides the site status; it stays, marked as an override, until cleared.
**Blocked by:** 03.
- [ ] The override survives a re-check and a restart.
- [ ] Clearing it shows the last measured result again.

### 05: Status summary
**What to build:** one API read gives site status (with override flag), latest release, last push and uncommitted changes.
**Blocked by:** 01, 03, 04.
- [ ] Each field is present or explicitly empty, never missing.

### 06: Safe push of the current branch
**What to build:** a push preview (branch, upstream, commits ahead) and a push that needs that preview confirmed, current branch to its own upstream only, never forced.
**Blocked by:** Hermes backend on origin, writeback ADR.
- [ ] No upstream: refused with a reason, nothing pushed.
- [ ] A rejected (non-fast-forward) push is reported, never retried with force.
- [ ] The push uses the confirmed branch and count; if either changed, it asks again.

### 07: Folder not found and Relink
**What to build:** a linked project whose folder is gone reads as "folder not found", and Relink points it at a new folder, keeping its id and history.
**Blocked by:** Hermes backend on origin.
- [ ] Repo reads return the folder-missing state, not an error.
- [ ] Relink to a folder that is not the same repo is refused with a reason.

### 08: Deployed view, folder banner and push prompt screens
**What to build:** the screens for 01 to 07, the same as drawn.
**Blocked by:** boards for the Deployed view (summary, Released tab, Live tab), the folder-not-found banner and the push confirm prompt.
