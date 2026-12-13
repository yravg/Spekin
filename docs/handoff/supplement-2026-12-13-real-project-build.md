# Real-project boards: the build (S60 to S63, plan lines 9, 11, 12, 16), 13 Dec 2026

Owner approval, 13 Dec 2026: "Yes, approve all and build". That covers boards S60, S61, S62 and S63 and the 10
recommendations in [supplement-2026-12-13-real-project-boards.md](supplement-2026-12-13-real-project-boards.md).
Boards: `docs/design/spekin-canvas/boards-real.mjs` (built as `project/S6x-*.dc.html`; offline copies in
`offline/S6x-*.html`, open them in any browser).

## Continue prompt

```text
Repo: yravg/Spekin, branch main (S60, S61, S62, S63 are all done, on main and live: 556cc6a, be15f69, 5a6f834, 32e480e).
Read first: AGENTS.md, then docs/handoff/supplement-2026-12-13-real-project-build.md.
Status: All four real-project boards (S60-S63, plan lines 9, 11, 12, 16) are built, on main, deployed to https://spekin.tail314bf8.ts.net, and verified (npm run gate exit 0; S60 6/6, S63 5/5 state gates; shared yravg canvas check 194/194 PASS 0 FAIL; live Playwright proof at 1440x900 and 390x844 with 0 errors and 0 overflow).
Next step: S64 (Codebase organiser, Item 75) waits for owner approval before build; see docs/handoff/supplement-2026-12-13-codebase-organiser-board.md.
```

## Status

| Board / plan line | Status | Commits | Evidence |
| --- | --- | --- | --- |
| S61 Phone tabs (line 9) | done, on main, live | `556cc6a` | state gate 4/4 at 0 % pixels; shared check PASS |
| S62 Sign-in gate, People and access (line 12) | done, on main, live | `be15f69`, `5a6f834` | state gate 5/5 (`wrong` 0.13 %, others 0 %); shared check 183 PASS 0 FAIL; vitest 671/671; `npm run gate` exit 0; live https proof below |
| S60 Live stages 04 to 08 (line 11) | done, on main, live | `32e480e` | state gate 6/6 (0.21–0.22 % pixels); shared check 11/11 PASS 0 FAIL (194/194 total); `live_contracts` Rust test + vitest 675/675; `npm run gate` exit 0; live proof below |
| S63 Planning as the PRD interview (line 16) | done, on main, live | `32e480e` | state gate 5/5 (0.22–0.23 % pixels); shared check PASS 0 FAIL; `live_interview` Rust test (including local `PRD.md` commit in linked folder without push); `npm run gate` exit 0; live proof below |

### S62: what was built

- **Rust owns the rules.** `crates/spekin-core/src/people.rs`: codes stored as HMAC-SHA256 hashes (same as the
  older `tools/app/people.mjs`, so its file and passcodes still work: test
  `reads_the_older_passcode_file_and_its_passcode_still_signs_in`); 5 wrong tries lock that e-mail for 15 minutes;
  sessions last 30 days; New code, Pause and Remove end that person's sessions, with the reason.
  `crates/spekin-server/src/people.rs`: `/api/people`, `/api/people/code`, `/pause`, `/remove`, `/sign-in`,
  `/session`, `/sign-out`; file `$SPEKIN_DATA/people.json` (mode 0600, never in git). Test
  `crates/spekin-server/tests/people_access.rs`.
- **The web gate is transport only.** `apps/web/gateway/tailnet-gate.ts` carries the sign-in to Rust, keeps
  the session in an HttpOnly, Secure, SameSite=Strict cookie, serves the app page (and, in dev, only the shared
  code under `/@fs`) to a device that is not signed in so React draws the gate, and refuses `/api/people` from
  any other device. No `?spk=` unlock links; Spekin sends no e-mail. This computer never needs a code.
- **React.** `apps/web/src/auth/GateScreen.tsx` (desktop and phone), `SessionGate.tsx` (in front of every page in
  live mode; a signed-out tab lands on the gate with the banner, checked on every 401, on focus and every 30 s),
  `PeopleScreen.tsx` at `/settings/people` (Cmd/Ctrl+K "S62"). `/masuk` goes to the gate in live mode; the demo
  keeps it. Sample gate: `/sign-in` (sample person `rina@meranti.example`, code `abcde-fghjk-mnpqr-stuvw`).
- **Board fix.** S62 drew the empty-list wording as page text; it moved into the board note
  (`boards-real.mjs`, rebuilt). After a wrong try the code field shows its first two groups (as drawn), never
  the whole code.

### S62: live proof (https://spekin.tail314bf8.ts.net, live checkout at `5a6f834`)

Playwright from this Mac through Tailscale (so it counts as another device), with a throwaway person added
and removed afterwards (the live list is back to 1 person):

| Check | 1440 x 900 | 390 x 844 |
| --- | --- | --- |
| Any page shows the gate | yes | yes, `data-tier="phone"` |
| Wrong code | "That e-mail and code do not match. 4 tries left, then wait 15 minutes." | same |
| Right code | signed in, lands on S27, `/__spekin/me` names the person | same |
| `/api/people` from that device | 403 | 403 |
| Horizontal overflow (gate, after) | 0, 0 | 0, 0 |
| Card | x 928, width 440 | x 16, width 358 (16 px each side) |
| Page and console errors | 0 | 0 |

5 wrong tries for one e-mail: 401, 401, 401, 401, 429 `locked`. Owner Pause sending an open tab back to the
gate with the banner, and New code lifting a lock, were proven on a private live-mode instance behind a local
https proxy that stands in for `tailscale serve` (scripts were scratch files, not kept).

## S60 and S63: what was built (`32e480e`, 13 Dec 2026)

- **S60 Rust backend (`crates/spekin-core/src/contracts.rs`, `live.rs`, `crates/spekin-store-fs/src/lib.rs`, `crates/spekin-server/src/live.rs`):**
  - `contracts_from_spec` derives build contracts from an accepted spec revision (preserving `changed_at` for unchanged contracts, marking old evidence `stale` when a contract changes); `contracts_stages` computes stages 04–07 honestly from contracts & evidence.
  - `GET /api/projects/{id}/contracts` returns real stored contracts, evidence, and matrix for live projects.
  - `POST /api/projects/{id}/contracts/run` runs checks for one contract or stage on demand (never automatically) on the current commit and persists evidence; `POST /api/projects/{id}/contracts/evidence` records individual check evidence.
  - `ProjectRecord.link_id` + `PUT /api/projects/{id}/link` attaches or detaches a linked folder on an own project so 08 Deployment reuses `/api/links/{id}/...` (summary, releases, live check, manual override, commit, push confirm, relink) or shows `"Link its folder"` when unlinked.
  - Integration test: `crates/spekin-server/tests/live_contracts.rs`.
- **S60 UI & second sample project (`apps/web/src/stages/RealStageViews.tsx`, `LiveStageScreen.tsx`, `RealSampleShell.tsx`):**
  - Second fictional sample project `/p/meranti-live/:stage` (`REAL_SAMPLE_PROJECT_ID`) gives S60 and S63 their own pixel-checked sample routes without colliding with S35 on `/p/meranti-yard`.
  - Wired into `LiveProjectShell.tsx`, `routes.tsx`, `screens.ts` (`S60` → `/p/meranti-live/frontend`), `tools/harness/paths/S60.json`, and `tools/canvas-check/scenes/S60.mjs`.
- **S63 Rust backend (`crates/spekin-core/src/interview.rs`, `crates/spekin-store-fs/src/lib.rs`, `crates/spekin-server/src/live.rs`):**
  - Step-by-step PRD interview persisted in `interview.json`: `GET /api/projects/{id}/planning/interview`, `POST /planning/start`, `POST /planning/answer` (decision `D-00n` or skip `OQ-0n`, cap of 12 questions), `POST /planning/prd` (compiles versioned `prd.md`), `POST /planning/prd/accept` (marks Planning Ready, generates spec draft for Specification, and in a linked folder writes & commits `PRD.md` locally without pushing), and `POST /planning/back`.
  - Integration test: `crates/spekin-server/tests/live_interview.rs`.
- **S63 UI (`apps/web/src/planning/PrdInterviewViews.tsx`, `LivePrdInterviewScreen.tsx`):**
  - One question at a time with recommended answer, alternatives, Accept / Edit / Skip, 12-question progress bar, `"Enough, write the PRD"` with Indonesian tooltip `"Cukup, buat PRD"`, PRD draft review, and 5-step hand-off flow.
  - Wired into `LiveProjectShell.tsx`, `RealSampleShell.tsx`, `screens.ts` (`S63` → `/p/meranti-live/planning`), `tools/harness/paths/S63.json`, and `tools/canvas-check/scenes/S63.mjs`.

### S60 & S63: live proof (`32e480e`, deployed to `/Users/ricodmarlon/Developer/github/yravg/Spekin`)

- `https://spekin.tail314bf8.ts.net/` at `1440x900` and `390x844`: HTTP 200, S62 gate, `0` horizontal overflow, `0` page/console errors.
- `http://127.0.0.1:5173/p/meranti-live/frontend`, `/deploy` (with `Push…` confirm dialog), and `/planning` (`Start the interview` → `Enough, write the PRD` → `Accept PRD r1`): HTTP 200, `0` horizontal overflow, `0` page/console errors.
- State gates: S60 6/6 PASS, S63 5/5 PASS; shared `yravg-extensions` canvas check: lock PASS (51 screens), S60 + S63 11/11 PASS (0.21–0.23 % pixels, 0 words missing), 194/194 total PASS, 0 FAIL.
- `npm run gate`: exit 0 (vitest 75/75 files, 675/675 tests; Rust fmt, clippy `-D warnings`, workspace tests; `check:contracts` current).

## Open decisions

- **Where People and access opens from.** The S27 Settings button is still the drawn "intent only" control;
  People opens from Cmd/Ctrl+K (S62) and `/settings/people`. Recommendation: when a Settings screen is drawn,
  give it a People and access row; no board change now.

## Known issues and what was not checked

- On 13 Dec at 12:48:58 this worker's cleanup command stopped the live service process once (a `pkill`
  pattern matched it); launchd restarted it at once and it answered 200. Stop processes by PID only.
- In dev mode through an https proxy, Vite's hot-reload socket fails for a signed-in other device (console
  noise only; the live address runs the built bundle, which has no hot reload).
- Not checked: a real phone on the tailnet (the 390 run is headless Chromium).
