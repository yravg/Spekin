Source: Claude (mattpo-mode, Spec and tickets playbook), from the owner's grilling session of 11 Dec 2026
Received: 2026-12-11
Status: new
Affects: linked projects (`/api/links*`, `LinkedProject`, `LinkedHosting`, `GitStatus` on `feat/import-existing-project` at `4ab9ae7`), the `deploy` stage, a new Deployment view (no board yet), GLOSSARY, a repository-writeback ADR
Builds on: [linked-projects-deployment.md](linked-projects-deployment.md) (owner rulings D-1 … D-6)

# Linked projects: reaching Deployed, and the Deployed view

Every product decision below is the owner's own answer from the grilling session of 11 Dec 2026. That session came after rulings D-1 … D-6 and sharpened them: where this file and D-1 … D-6 differ, this file holds the later answer, listed under "Where this refines D-1 … D-6". Nothing here is accepted into the living spec until the lead triages it (incoming/README.md).

## Where this refines D-1 … D-6

- **D-4 (stage move automatic):** linked-projects-deployment.md §1 reads D-4 as files joining the Deployment stage by keyword. The later answer is about the project: the linked project as a whole moves into `deploy`, automatically, forward only, and only on a release tag. Keyword file grouping stays as it is.
- **D-5 (release tag):** a release tag is exactly `vX.Y` or `vX.Y.Z`. A live site with no tag does not move the project.
- **D-6 (summary on top, release timeline below):** the timeline becomes two tabs under the summary: **Released** (the timeline) and **Live** (the site).
- **D-1 (check on tab open, override):** slow means over 3 seconds; the override stays, with a badge, until the owner clears it; one site address per project, set by the owner.
- **D-2 (every push confirmed):** a push goes only from the current branch to its own upstream, never forced, and the confirm shows the branch and the number of commits.
- **D-3 (Relink):** Relink keeps the link's id and history. Today `LinkUpdateRequest` has no path field, so Relink needs a new route (ticket 07).

## Problem Statement

The owner already has projects that live in their own folders and git repos. Spekin can now link one in place (`/api/links*`, on `feat/import-existing-project`), but it cannot yet tell when that project has shipped, show what was released and whether the site is up, or push its commits safely. The owner wants Spekin to follow a linked project all the way to Deployed without copying it and without a deploy button.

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
- **Stage mapping:** "Deployed" is the existing `deploy` stage (label "Deployment", last in `LINKED_STAGE_ORDER`). `LinkedProject` has no current-stage field today (its `stages` group files), so ticket 02 adds one: `current_stage`, one of the eight ids, defaulting to `planning` for existing records. No new stage id.
- **Rust core owns the rules (house rule 6):** release-tag parsing and ordering, the forward-only stage move, the slow threshold, the override, the push guard (current branch, own upstream, never force, commit count) and the folder-missing state are core functions with unit tests. The server exposes them as API routes. The TS contracts are generated from the Rust types, as today.
- **Release tags:** a tag counts only if the whole name matches `v<int>.<int>` or `v<int>.<int>.<int>`. Order newest first by semantic version, ties by tag date. Notes come from an annotated tag's message; a lightweight tag has empty notes.
- **Stage move:** evaluated when the project is opened or refreshed. If at least one release exists and the current stage is before `deploy`, the stage becomes `deploy` and one audit entry is written. The move never goes backwards, and nothing else moves the stage into `deploy` automatically.
- **Live check:** one request to the stored address when the Live tab opens (and on an explicit re-check). Result: up (2xx/3xx within 3 s), slow (2xx/3xx after 3 s), down (error, timeout or 4xx/5xx), plus response time and checked-at, written to `LinkedHosting.status` and `last_checked` (a response-time field is added). The address is `LinkedHosting.url`, which the owner sets through the existing update route. Today the linker also fills `url` from `package.json` `homepage` or `CNAME`; an address the owner set always wins over a detected one (Open question 3). No background timer.
- **Override:** stored per project with the status the owner chose. While set, it is what the summary and Live tab show, marked as an override, and the last measured result is still kept. It stays until the owner clears it.
- **Push guard:** the existing push route runs a plain `git push`. It becomes: push `HEAD`'s branch to its configured upstream only, and only when the request carries the branch and ahead count the owner confirmed and both still match `GitStatus` (`branch`, `upstream`, `ahead`). No upstream means no push and a clear reason. Never `--force` or `--force-with-lease`.
- **Last push:** git keeps no push time for the folder. Spekin records the time of each push it makes on the link record; pushes made outside Spekin show as "not set" unless the lead picks another source (Open question 4).
- **Folder missing:** already built: `LinkedEntry.present = false` and HTTP 409 `folder_not_found` on file and git reads. Relink takes a new path chosen by the owner, checks it is the same repo, and keeps the link's id, stages, hosting and history.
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

Checked against `feat/import-existing-project` at `4ab9ae7` (backend `f0ff459`, rulings `4ab9ae7`, ADR 0010 replacing 0009). The seams named here are the ones that branch defines: `/api/links*`, `LinkedProject`, `LinkedHosting`, `GitStatus`, `GitAction`.

## Open questions for the lead

1. Settled: "Deployed" is the `deploy` stage of `LINKED_STAGE_ORDER`.
2. Which lane owns linked-project files (core.md / ui.md)?
3. Should a detected site address (`homepage` or `CNAME`) still fill `url` when the owner has set none, or should `url` stay "not set" until the owner sets it?
4. Last push: only pushes Spekin made, or also read the upstream ref's reflog for pushes made outside Spekin?

## Tickets (proposed, local)

Each ticket is a vertical slice from git fixture to API route. The screen part of every slice is blocked on a board.

### 01: Release list from a linked project's tags
**What to build:** the API returns every release tag of a linked project, newest first, with date, commit and notes.
**Blocked by:** none (linked-project backend is on origin at `4ab9ae7`).
- [ ] Only vX.Y and vX.Y.Z tags count; v1.2-beta, release-1 and 1.2.3 do not.
- [ ] Order is newest version first.
- [ ] Annotated tag notes come through; lightweight tags have empty notes.

### 02: Automatic, forward-only move into Deployed
**What to build:** a `current_stage` field on `LinkedProject` (one of the eight stage ids, `planning` for existing records), and opening or refreshing a linked project with at least one release moves it into `deploy`, once, and never back. Keyword file grouping in `stages` is untouched.
**Blocked by:** 01.
- [ ] Existing link records load with `current_stage = planning`.
- [ ] No release: the stage is unchanged.
- [ ] First release: the stage becomes `deploy` with one audit entry.
- [ ] Deleting the tag afterwards does not move the stage back.

### 03: Live site address and on-demand check
**What to build:** the owner sets `LinkedHosting.url` through the existing update route; a check returns up, slow (> 3 s) or down, the response time and the checked time, stored in `LinkedHosting.status` and `last_checked`.
**Blocked by:** none (Open question 3 decides whether a detected address still fills an empty `url`).
- [ ] An address the owner set is never replaced by a detected one.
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
**What to build:** harden the existing push route (plain `git push` today): it takes the branch and ahead count the owner confirmed from `GitStatus`, pushes the current branch to its own upstream only, never forced, and records the push time for "last push".
**Blocked by:** writeback ADR.
- [ ] No upstream: refused with a reason, nothing pushed.
- [ ] A rejected (non-fast-forward) push is reported, never retried with force.
- [ ] The push uses the confirmed branch and count; if either changed, it asks again.

### 07: Folder not found and Relink
**What to build:** a Relink route that points a linked project at a new folder, keeping its id, stages, hosting and history. Folder-not-found reads are already built (`present = false`, 409 `folder_not_found`); `LinkUpdateRequest` has no path field, so Relink is a new route.
**Blocked by:** none.
- [ ] After Relink, `present` is true and the id is unchanged.
- [ ] Relink to a folder that is not the same repo is refused with a reason.

### 08: Deployed view, folder banner and push prompt screens
**What to build:** the screens for 01 to 07, the same as drawn.
**Blocked by:** boards for the Deployed view (summary, Released tab, Live tab), the folder-not-found banner and the push confirm prompt.
