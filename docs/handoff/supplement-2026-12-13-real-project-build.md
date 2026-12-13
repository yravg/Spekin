# Real-project boards: the build (S60 to S63, plan lines 9, 11, 12, 16), 13 Dec 2026

Owner approval, 13 Dec 2026: "Yes, approve all and build". That covers boards S60, S61, S62 and S63 and the 10
recommendations in [supplement-2026-12-13-real-project-boards.md](supplement-2026-12-13-real-project-boards.md).
Boards: `docs/design/spekin-canvas/boards-real.mjs` (built as `project/S6x-*.dc.html`; offline copies in
`offline/S6x-*.html`, open them in any browser).

## Continue prompt

```text
Repo: yravg/Spekin, branch main (S61 and S62 are on main: 556cc6a, be15f69, 5a6f834).
Read first: AGENTS.md, then docs/handoff/supplement-2026-12-13-real-project-build.md, then
docs/handoff/supplement-2026-12-13-real-project-boards.md (the 10 binding recommendations).
Next step: agree with the owner how S60 and S63 are cut into tickets (see "S60 and S63: what the next
session must know"), then build S60 (plan line 11) for your own projects in the S35 shell: stages 04 to 07 list the
project's contracts, checks and evidence from GET /api/projects/{id}/contracts (states "front" and
"states"); 08 Deployment shows "Link its folder" when the project has no linked folder, and reuses the
Deployment pieces S59 already built for linked folders (apps/web/src/linked/) when it has one. Then S63
(plan line 16): Planning for real projects as the PRD interview. Write tools/harness/paths/S60.json and
S63.json, set open routes in apps/web/src/workspace/screens.ts, regenerate scenes
(node tools/canvas-check/gen-scenes.mjs).
Checks that must pass: npm run gate (exit 0); APP_URL=http://127.0.0.1:<port> node tools/harness/state-gate.mjs S60
(and S61, S62, S63, S02); the shared yravg canvas check (0 FAIL); after deploy, Playwright on
https://spekin.tail314bf8.ts.net at 1440 and 390 with 0 page errors and 0 horizontal overflow.
Rules: Rust owns server and data logic; TS for UI; design tokens only; never force push; fetch and rebase
before every push; the audit-fixes worker also pushes to main.
```

## Status

| Board / plan line | Status | Commits | Evidence |
| --- | --- | --- | --- |
| S61 Phone tabs (line 9) | done, on main, live | `556cc6a` | state gate 4/4 at 0 % pixels; shared check PASS |
| S62 Sign-in gate, People and access (line 12) | done, on main, live | `be15f69`, `5a6f834` | state gate 5/5 (`wrong` 0.13 %, others 0 %); shared check 183 PASS 0 FAIL; vitest 671/671; `npm run gate` exit 0; live https proof below |
| S60 Live stages 04 to 08 (line 11) | open, needs a ticket cut first | | Deployment for linked folders is already built in S59 (`0c0c2ac`, another worker); own projects still show only the readiness note; see the three gaps below |
| S63 Planning as the PRD interview (line 16) | open, needs Rust interview endpoints first | | see below |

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

## S60 and S63: what the next session must know (found 13 Dec, nothing built yet)

S60 is not only screens. Three gaps were found before any code was written:

1. **Own projects have no contracts.** `GET /api/projects/{id}/contracts` returns empty lists for every real
   project (`crates/spekin-server/src/lib.rs`, `project_contracts`: "until a later card makes them"). The
   "front" state (C-04 with checks, evidence and a log) needs Rust to make contracts from the accepted spec,
   store them, and store evidence. "Run C-04 again" needs a Rust endpoint that runs a contract's checks
   through the user's agent on the current commit and stores the result (recommendation: runs only when the
   owner presses Run).
2. **Own projects are not tied to a folder.** Deployment (summary, releases, live check, override, push,
   relink) exists only for linked folders (`/api/links/{id}/...`, built in S59 by `0c0c2ac`). An own project
   record has no link id, so 08 Deployment for it can only show "Link its folder" (recommendation 1) until a
   project-to-folder field exists in Rust.
3. **Sample routes are taken.** S60's drawn states use Meranti Yard's `/p/meranti-yard/frontend` and
   `/backend`, which the S35 board's states already own in sample mode (`tools/harness/paths/S35.json`).
   S60's sample states need their own way in (for example a second, fictional real-project sample), or the
   board must be marked live-only, which leaves its pixels unchecked.

Recommendation: cut S60 into tickets (Rust contracts from spec; Rust run-checks and evidence; project-to-folder
link; the stage pages shared with S59; the sample way in) and agree the cut with the owner before building.
S63 (PRD interview) has the same shape: it needs Rust endpoints for one question at a time
(`planning/answer`, `planning/prd`, accept the PRD into a spec draft) beside today's one-shot drafts in
`apps/web/src/planning/live-planning.ts`.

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
