# Linked projects · stage views and the Deployment surface — draft requirements

```
Source: Claude Duet (orchestrator session, via owner channel)
Received: 2026-12-11
Ruled: 2026-12-11 (owner rulings D-1 … D-6, recorded in the next section)
Status: triaged (new | triaged | accepted | rejected)
Affects: future linked-projects screens; no board, card or drawing yet
```

> **Owner rulings received 2026-12-11** (D-1 … D-6, next section); where a section below predates a
> ruling, the ruling wins. No frontend is built from this doc until a board exists and a card links
> to it, and no Deployment tab UI is built until a design exists. "Build the same as drawn" still
> stands — there is no drawing yet, so this doc is requirements only.

## Owner rulings — 11 Dec 2026

Enrico ruled on 2026-12-11. Each ruling is binding on the requirements that follow.

- **D-1 · Live-site status.** Spekin checks the site each time the Deployment tab opens
  (**up / down / slow**), with a manual override for planned maintenance.
- **D-2 · Git.** Spekin may commit freely in a linked folder; every push needs Enrico's explicit
  confirm.
- **D-3 · Folder not found.** Show a banner on the project with a **Relink** button to pick the new
  location. No automatic search.
- **D-4 · Stage move into Deployment.** Automatic.
- **D-5 · Deployed signal.** A release tag (e.g. `v1.2`) only. Merges to `main` do not count.
- **D-6 · Tab layout.** Status summary on top (**live site status**, **latest release tag**,
  **last push**, **uncommitted changes**), release timeline below, newest first.

**Do not build the Deployment tab UI until a design exists.**

## 0. Where the feature stands today

Committed on `feat/import-existing-project` (`f0ff459`, 23 files, 1,735 insertions):

- **Contracts:** 17 types in `crates/spekin-core/src/linked.rs`, generated into
  `packages/contracts/src/generated/` and exported through `index.ts`.
- **Routes:** seven path patterns, ten handlers, registered beside the real-project routes:
  `GET|POST /api/links`, `GET|PATCH|DELETE /api/links/{id}`,
  `GET /api/links/{id}/files`, `GET /api/links/{id}/content`,
  `GET /api/links/{id}/git`, `POST /api/links/{id}/git/commit`,
  `POST /api/links/{id}/git/push`.
- **Test:** one route test (`crates/spekin-server/tests/links.rs`) driving a spawned server with
  `SPEKIN_DATA` pointed at a temp dir: link a temp folder, read it back, link a missing path,
  expect `folder_not_found`.
- **Evidence at that commit:** core+server suites 733 passed / 0 failed; clippy 0 warnings;
  `npm run typecheck` exit 0.

**No screen draws any of it.** There is no linked-projects UI anywhere in `apps/web/src`. This doc
is the requirements draft for that UI, for the owner to review before anything is drawn or built.

Owner rules carried into every requirement below (all ruled 11 Dec 2026):

- **Link in place.** Records point at folders that already exist on this computer; Spekin reads them
  in place and never copies, clones or moves.
- **Never guess.** Every detected field stays blank where the repo does not confirm it.

## 1. What a linked project shows, stage by stage

A linked folder gets the same eight stages an imported project would, in the canonical order
(`LINKED_STAGE_ORDER`): **planning, spec, design, frontend, backend, integration, testing, deploy**.
Labels the shell already uses (`apps/web/src/data/source.ts`): Planning, Specification, Design,
Frontend, Backend, Integration, Testing, Deployment.

For each stage the view shows:

1. **Stage summary** — free text; blank until a person fills it in.
2. **Files assigned to the stage** — deterministic whole-segment keyword matching on lower-cased
   path segments, independent of walk order. Example, the deploy stage matches: `deploy`,
   `deployment`, `deploys`, `docker`, `infra`, `infrastructure`, `k8s`, `helm`, `ops`,
   `operations`.
3. **Task lists** — parsed from `tasks.json`, `todo.md`, `tasks.md` or `todo.yaml` inside the
   folder; each item is `{text, done}`.

Stages with no match still appear, with an empty file list, so the view can show all eight. The
file view is capped: at most 20,000 files scanned, 256 KiB read per file, with `truncated` and
`binary` flags carried through to the view. Ignored directories (`.git`, `node_modules`, `target`,
`dist`, `vendor`, and similar) never appear.

**D-4 rules the stage move into Deployment automatic** — files join the Deployment stage by the
matching above, with no manual staging step.

## 2. The Deployment view (stage `deploy`, label "Deployment")

**D-6 rules the tab layout:** a status summary on top — **live site status**, **latest release
tag**, **last push**, **uncommitted changes** — and the release timeline below, **newest first**.

Four fields, from the contract type `LinkedHosting`:

| View field    | Contract field | Confirmed source today                          | Blank renders as |
|---------------|----------------|--------------------------------------------------|------------------|
| Host          | `provider`     | detection files: `vercel.json`→Vercel, `netlify.toml`→Netlify, `fly.toml`→Fly, `railway.json`→Railway | "not set" |
| URL           | `url`         | `package.json`'s `homepage` field, or a `CNAME` domain (trimmed, `https://` prefixed) | "not set" |
| Status        | `status`      | **D-1:** probed each time the Deployment tab opens — up / down / slow, plus a manual override for planned maintenance | "not set" until the first probe |
| Last checked  | `last_checked` | **D-1:** timestamp of the latest probe on tab open | "not set" until the first probe |

**Rendering rule (owner, 11 Dec 2026):** a blank field shows **"not set"** — never a placeholder
dash, never a guessed value, never a hidden row. The four fields are always present, in this order.

**O-1 is ruled (D-1).** Spekin checks the URL each time the Deployment tab opens and reports
**up / down / slow**, with a manual override for planned maintenance; the probe writes `status` and
`last_checked`. A field never probed renders "not set".

**D-5 rules the deployed signal:** a project counts as deployed only when it carries a release tag
(e.g. `v1.2`). A merge to `main` is not a deployed signal.

Latest release tag, last push and uncommitted changes are not in the `LinkedHosting` table above —
they are read from the linked folder's git. Extending the contract to carry them awaits the design.

## 3. Live-site preview: iframe with an open-link fallback

> **After the 11 Dec rulings:** D-6 lays the tab out as a status summary on top and a release
> timeline below, newest first, and names no preview frame. Whether an iframe preview survives in
> the tab at all is unresolved pending the design; the rules below stand for whatever preview the
> design draws.

- The preview appears **when and only when the URL is confirmed** (non-blank). An empty URL shows
  the "not set" field table, never a broken frame.
- An **"Open" affordance** (button or link, opens in a new tab) sits beside the preview and is
  always reachable. It is the fallback, not a decoration: the view must never depend on the frame
  loading.
- Many hosts refuse framing outright (`X-Frame-Options`, CSP `frame-ancestors` — any sign-in page
  among them). The open-link path works regardless of what the frame does.
- Unresolved: sandbox attributes, referrer policy, whether a "reload preview" action belongs here,
  and whether the frame loads third-party content into the app's session (cookies travel with it).

## 4. Folder-not-found state

Two moments, one vocabulary:

**(a) At link time.** Creating a link refuses a path that is not a folder: HTTP 422
`folder_not_found`, message `` `<path>` is not a folder on this computer `` (an unreadable path
gets the same code with "cannot be read"). The view must show the refusal verbatim and keep the
form usable for a corrected path.

**(b) After the fact.** A linked folder moved, was renamed or vanished. The record then reports
`LinkedEntry.present = false`, and file/git reads answer HTTP 409 `folder_not_found` — "the folder
`<path>` is no longer on this computer". The view must:

- badge the project **"Folder not found"** and show the recorded path;
- disable, or clearly fail, every folder-dependent action (files, content, git reads, commit, push);
- offer recovery per **D-3**: a banner on the project with a **Relink** button that picks the new
  location. No automatic search. The unlink route (`DELETE /api/links/{id}`, removes the record;
  the folder itself is never touched) remains available alongside it.

Note: the path is fixed once the link exists — `LinkUpdateRequest` carries no path field.
Re-pointing a link means unlink + re-link, and the view should say so plainly rather than pretending
an edit exists.

## 5. Git actions — ruled in behaviour (D-2); UI needs a design

The API exists (committed above). Semantics as implemented:

- **commit** runs `git add -A` then `git commit -m <message>` — "the folder's own git, its own
  identity, its own history". An empty message is refused (HTTP 400 `commit_message_required`).
- **push** runs plain `git push` — "never a force, never a rewrite".
- Commands are never interactive: `GIT_TERMINAL_PROMPT=0`, so anything that would ask for
  credentials fails instead of waiting for a keyboard. A 60-second timeout answers HTTP 504
  `git_timeout`; a git that cannot run answers HTTP 400 `git_could_not_run`.
- Results come back as `GitAction{ok, code, output}` — raw git output, unfiltered.

**Ruled 2026-12-11 (D-2):** Spekin may commit freely in a linked folder — no confirmation step for
a commit — but **every push needs Enrico's explicit confirm**.

**No UI for these actions may be built from this doc.** Writing into a person's real repository —
staging everything with `add -A`, pushing to its configured remote — is the highest-stakes surface
in this feature; the UI waits for a design, and the design must answer what remains open:

- **U-1** presentation of the push confirmation: type-to-confirm? a staged diff preview first?
- **U-2** whether push belongs in the first cut at all, or commit-only until proven.
- **U-3** branch safety: refuse or warn on `main`? warn on a dirty tree?
- **U-4** how much raw git output to show, and where.

This section is a requirement placeholder, not a spec: D-2 rules the behaviour; the presentation
awaits the design.

## 6. Candidate repos on this Mac (read-only listing, 11 Dec 2026)

Listed with directory scans only — nothing was linked, opened for writing, or changed. Because this
repo is public, the listing is deliberately short and carries no absolute paths: the full inventory
(including personal, thesis and employer-tool folders) stays on the machine, named where it lives —
`~/Developer/github/` (three org folders: `SillFromWindows`, `nexu-io`, `yravg`) and `~/dev/`.

Clear product/app candidates under `~/Developer/github/yravg/` (48 git-backed folders there; the
rest are personal, thesis or tool folders, intentionally not enumerated):

- **Milestonium** — live at `https://milestone.yraveragehub.io/` (Hostinger VPS); remote
  `github.com/yravg/yravgMilestone.git`
- **Clausarium**
- **Methorium**
- **HatchPOS**
- **SchedMate**
- **ModelBar**
- **planning-hub**
- **local-ai-stack**
- **generativescheduler**, **ai-scheduler-pro**
- **Morning Brief** (`~/dev/morning-brief`)

Not candidates by nature: `nexu-io/open-design` (upstream reference, vendored read-only) and
`_retired` (archived).

## 7. Open questions for the owner (after the 11 Dec 2026 rulings)

- **O-1** `status` / `last_checked` — **ruled (D-1):** Spekin checks the URL each time the
  Deployment tab opens and reports up / down / slow, with a manual override for planned maintenance.
- **O-2** iframe policy: sandbox attributes, and whether a refused frame should degrade silently to
  the open-link affordance or say "this site cannot be previewed" — **open.**
- **O-3** git actions — **ruled (D-2):** commit freely; every push needs Enrico's explicit confirm.
  How the confirmation presents itself remains open.
- **O-4** folder-not-found recovery — **ruled (D-3):** a banner on the project with a Relink button
  to pick the new location; no automatic search.
- **O-5** scope of the first cut: all eight stages drawn for a linked project, or Deployment first
  and the rest later? — **open.**

## 8. What this doc is not

- **Not a board.** No screen may be built from it until it is triaged, `accepted`, and a card links
  to it (incoming/README rules).
- **Not a design.** Layout, components, markup, classes, text, order and ids come from a board drawn
  first. This doc specifies what the surface must show and do; the drawing decides how it looks.