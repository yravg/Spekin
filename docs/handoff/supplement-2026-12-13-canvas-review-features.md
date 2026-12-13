# Supplement, 13 Dec 2026: three Design-canvas review features (Item 94), for approval

Canvas only, drawn **inside Spekin itself**, the same way as Item 91: three Design frames of the Spekin project "Spekin" on the live app. Enrico decided this on 13 Dec 2026 (via Aside) from findings 2, 3 and 4 of [supplement-2026-12-13-shared-stage-layout.md](supplement-2026-12-13-shared-stage-layout.md). No app code was changed and nothing was deployed. Findings 1 (add frame from UI), 6 (replace on re-upload), 10 (developer-tool domain) and 11 (share link) stay held and are not drawn here. After Enrico approves, the build goes to a draft PR only.

## Continue prompt

```text
Repo: yravg/Spekin, branch: main.
Read first: AGENTS.md, then docs/handoff/supplement-2026-12-13-canvas-review-features.md.
State: Item 94 boards are drawn as Design frames of the Spekin project "Spekin"
(id 6bda5595-6564-41ce-b18c-f10be5d0b500) on the live app, from the generator docs/design/canvas-review-features/:
S73 Before / After frame pair (finding 2), S74 NEW / PARTIAL marks and notes layer (finding 3),
S75 comment threads on a frame (finding 4). S73-S75 are reserved (screens.lock.json next: S76; screens.ts open: null).
Nothing is built. Findings 1, 6, 10 and 11 stay held.
Next step: wait for Enrico's approval (Accept each frame on the Design board, or answer the open decisions below).
Then build in a draft PR only (no merge, no deploy): Rust storage + endpoints first (crates/spekin-server, spekin-core,
spekin-store-fs), then the board in apps/web/src/shell/LiveDesign.tsx. Recommended order: S75, S74, S73.
Checks that must stay green: npm run check:rules, npm run check:sync, npm run canvas:lint,
npx vitest run apps/web/src/workspace/screens.test.ts, the shared yravg-extensions canvas check (lock PASS, 0 FAIL),
node docs/design/canvas-review-features/render-frames.mjs <pages> <png-out> (0 failed, 0 errors) and
node docs/design/canvas-review-features/check-live.mjs <png-out> (3 frames listed, 0 broken images, 0 page errors).
```

## Where the canvas lives

- **Owner view (Spekin sign-in):** `https://spekin.tail314bf8.ts.net/p/6bda5595-6564-41ce-b18c-f10be5d0b500/design`: frames `s73-frame-pair.html`, `s74-marks-layer.html`, `s75-comment-threads.html` (after the eight Item 91 frames). Each frame has a **Before | After** switch and a **State** row.
- **Repo copy (the real source, any agent):** `docs/design/canvas-review-features/`
  - `kit.mjs`: redraws today's live Design board chrome (top bar, stage bar, Design chat, Design frames tabs, Canvas | Preview | Document | Compare, Takes, Hand off, phone Frames screen) with the tokens of `packages/design/spekin.css`.
  - `features.mjs`: the three features, their feature IDs, and every state with Entry and Data.
  - `build-frames.mjs <out> [--push <project>]`: writes the pages; `--push` puts them in the project (`POST /od/api/projects/<id>/files`).
  - `capture-before.mjs <out>`: today's screenshots (board, Preview with Edit element on, Compare, phone 390×844).
  - `render-frames.mjs <pages> <png-out>`: renders every state and checks geometry; `check-live.mjs <png-out>`: checks the frames on the live board.
- **View locally without Spekin:** `node docs/design/canvas-review-features/build-frames.mjs /tmp/cr && open /tmp/cr/s73-frame-pair.html` (Before images need `before/review-*.png` next to the pages; capture them with `capture-before.mjs /tmp/cr/before` and rename to `review-<kind>.png`).
- **Before screenshots are not in git** (they are screenshots of the live app). They are uploaded in the project as `before/review-{board,preview,compare,phone}.png`.
- **After renders in git (sample data only, 22 files):** `docs/handoff/assets/canvas-review-features/s7{3,4,5}-*-after-<state>.png`.

## The three features

Nothing is removed. NEW = not in Spekin today; PARTIAL = exists in part. Today's code: `apps/web/src/shell/LiveDesign.tsx` (board, Preview, Edit element F221, Takes F201, Compare via `LiveReview`), `crates/spekin-server/src/live_frames.rs` (frame revisions: accept, reject, revert).

### S73 · Before / After frame pair (finding 2)

| ID | Kind | What | Exists today | Missing |
| --- | --- | --- | --- | --- |
| F692 | PARTIAL | Frame pair with a Before \| After switch | Compare (S33) shows two **revisions of one page** | A pair of two different frames, or a frame and an image |
| F700 | NEW | ⇄ Pair on each frame head, pick dialog (frame, existing image, upload) | nothing; images under `before/` are files, not frames | Button + dialog + labels |
| F701 | NEW | Before \| After switch on the frame head and in Preview (B / A keys), on phone too | nothing | One card shows either side |
| F702 | NEW | Pair health: side moved on (`paired at r1`, now r3) or side gone | Draft / Accepted rN pill | Revisions at pairing time; missing-side warning |

| State | Entry | Data |
| --- | --- | --- |
| Empty | Design › Canvas, frames and no pairs | `GET /api/projects/{id}/frames` · `pairs: []` |
| Pairing | Frame head › ⇄ Pair | frames + images under `before/` |
| In use · After | Board, paired frame (default After) | `pairs: [{after, before}]` |
| In use · Before | Paired frame › Before, or B in Preview | Before side at its current revision |
| Compare | Paired frame › Compare | LiveReview sides + the pair's Before |
| Edge · side changed or gone | After a new revision, or the Before file was deleted | `after_rev` 1 vs frame r3 · `before` path 404 |
| Phone | Phone › Design › Frames | same pairs; switch read-only, pairing on desktop |

### S74 · NEW / PARTIAL marks and notes layer (finding 3)

| ID | Kind | What | Exists today | Missing |
| --- | --- | --- | --- | --- |
| F703 | NEW | ◈ Marks toggle with count, Preview and Canvas | nothing | Layer on/off per person |
| F704 | NEW | Mark pin: NEW or PARTIAL + feature ID + label | Edit element (F221) picks an element but **changes the page** | Pick a point or element; nothing is sent to the agent |
| F705 | NEW | Navy note pin | nothing | Free-text note, same placing |
| F706 | NEW | Marks list: filter, group by feature ID, clusters (+n) | nothing | Right pane |
| F707 | NEW | Marks carried to the next revision; lost ones listed | Accept makes rN | Re-anchor per revision; list what lost its element |

States: Empty · Adding a mark · In use · Layer off · On the board (counts) · Edge many marks (26) · Edge new revision (22 found, 2 lost) · Phone (read-only, bottom sheet). Entry and Data per state are on the frame.

### S75 · Comment threads on a frame (finding 4)

| ID | Kind | What | Exists today | Missing |
| --- | --- | --- | --- | --- |
| F708 | NEW | Comment pin on a frame (point + revision) | nothing | ✉ Comments button, click to start |
| F709 | NEW | Thread: reply, resolve, reopen | DesignChat is one stage-wide chat | Per-thread replies and status |
| F710 | NEW | Open-comment count on the frame head; "Open comments only" filter | Draft / Accepted pill only | Count + filter; warn before Accept |
| F711 | NEW | Thread on an older revision: "on r2 · page changed", View r2, Compare r2 · r3 | Accept / Revert revisions | Thread keeps its revision |
| F712 | PARTIAL | Ask the agent from a thread | Edit element sends one change (F221) | Send the thread as the request, link the reply back |

States: Empty · In use · Resolved · On the board · Edge revision changed (anchor found / element gone) · Edge many threads (40, 12 open) · Phone (reply and resolve in a bottom sheet).

## Data model each feature needs (proposed only, Rust)

Same pattern as frame revisions today: rules in `spekin-core` (a new `frames_review` module beside `frames`), files in `spekin-store-fs` under the project, handlers in `crates/spekin-server/src/live_frames.rs`, every write an `audit_event`. Only a person's request writes; a run never does. Frame keys use the existing `frame_key` / `frame_path`.

```text
FramePair      { id, after: path, before: { kind: frame|image, path }, labels: { before, after },
                 after_rev_at_pair: Option<u32>, before_rev_at_pair: Option<u32>, made_by, made_at }
                 store: projects/<id>/design/pairs.json
Mark           { id, path, revision: u32, kind: new|partial|note, feature: Option<"F\d+">, label, note,
                 anchor: { selector, dx, dy, x_pct, y_pct }, by, at }
                 store: projects/<id>/design/marks/<frame_key>.json
Thread         { id, path, revision: u32, anchor, status: open|resolved, comments: [{ id, by, body, at }],
                 resolved_by, resolved_at }
                 store: projects/<id>/design/threads/<frame_key>.json
```

| Endpoint (proposed) | Does |
| --- | --- |
| `GET /api/projects/{id}/frames` | existing; `FramesView` gains `pairs`, mark counts and open-thread counts per frame |
| `POST /api/projects/{id}/frames/pairs` · `DELETE …/pairs/{pair}` | pair / unpair (422 bad path, 404 side missing, 409 already paired) |
| `GET …/frames/marks?path=` · `POST …/marks` · `PATCH …/marks/{mark}` · `DELETE …/marks/{mark}` | marks of one frame; PATCH moves or re-places |
| `GET …/frames/threads?path=&status=` · `POST …/threads` · `POST …/threads/{t}/replies` · `POST …/threads/{t}/resolve` · `POST …/threads/{t}/reopen` | threads |
| `POST …/threads/{t}/ask` | sends the thread to the Design chat through the existing element-edit path (F712) |

Anchors are resolved in the browser on the pickable copy of the page that Edit element already uses (`odRunClient.pickablePage`), so the sandboxed frame stays scripts-only. Hand-off (F261) adds `marks.json` and open threads as text beside the pages; the page files stay byte-equal. Gate cases to add: each endpoint with a valid input, an unknown frame (404), a bad path (422), a stale revision (409).

## Open decisions (with a recommendation)

1. **How a pair is stored.** *Recommend:* metadata (`pairs.json`), not a file-name rule; suggest a pair automatically when `before/<name>.png` matches a frame name.
2. **Marks across revisions.** *Recommend:* anchor to the element (selector + offset), carry to each new revision, list the ones that lose their element; never drop silently.
3. **Comments across revisions.** *Recommend:* a thread keeps the revision it was made on and follows the frame; show "on r2 · page changed" and offer Compare r2 · now.
4. **Marks and comments in the hand-off.** *Recommend:* yes, as `marks.json` and open threads in text beside the pages; never written into the page.
5. **Phone.** *Recommend:* pairs and marks read-only on phone; threads can be read, replied to and resolved on phone.
6. **Who writes.** *Recommend:* any signed-in person with access (`people.json`) adds marks and comments; the agent may reply only through "Ask the agent" and never resolves.
7. **Accept with open threads.** *Recommend:* Accept warns when a frame has open threads but does not block.
8. **Build order.** *Recommend:* S75 comments first (it unblocks approval in Spekin), then S74 marks, then S73 pairs.

## New Spekin gaps hit while drawing this canvas

| # | Gap | What happened | Suggested fix | Workaround used |
| --- | --- | --- | --- | --- |
| 12 | No groups on the board | The three Item 94 frames sit in one grid with the eight Item 91 frames; nothing separates two reviews | Frame groups or sections (by item), collapsible | File names start with the screen number (`s73-…`) so they sort after `08-…` |
| 13 | Frame picker row wraps | With 11 frames the Preview / Compare picker takes two rows and the page loses height | One row that scrolls, or a dropdown past ~8 frames | None |
| 14 | Images under `before/` are invisible on the board | Uploaded screenshots are files only; you cannot see or pick them in the Design UI | This is what S73's pick dialog (F700) would list | Pages reference them by relative path |

Findings 5, 7, 8 and 9 of Item 91 were hit again (one file per upload, Preview does not fit, top 900 px thumbnails, title is the file name). Not re-listed.

## Status

| Part | Status | Evidence |
| --- | --- | --- |
| Generator `docs/design/canvas-review-features/` | done | this commit |
| Frames in the Spekin project | done | `check-live.mjs`: 11 frames on the board, the 3 new ones listed, every state clicks in Preview, Before images 4 + 3 + 4 loaded, 0 broken, 0 page errors |
| Renders | done | `render-frames.mjs`: 25 renders (22 After states + 3 Before), 0 failed (0 overflow, 0 clipped panes, 0 sideways scroll, 0 broken images), 0 console errors |
| S73–S75 reserved | done | `screens.lock.json` next S76; `screens.ts` open: null; screens.test 13/13 |
| Owner approval | open | Accept each frame on the Design board or answer the decisions |
| Build | open | draft PR only, after approval |

## Not checked

- Dark theme; tablet width (phone 390 and desktop 1232 window only).
- Contrast or slop scan of the drawn boards.
- Before screenshots show today's board in sample state (no real pairs, marks or threads exist to capture).
