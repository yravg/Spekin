# Item 92 follow-up: repeatable sign-in for the Aside bot (password via one-time link)

## Continue prompt

> Repo yravg/Spekin, branch `yravg/item-92-aside-credential`, draft PR #189. Read `AGENTS.md`, then this file.
> Merged (`861c542`, 14 Dec 2026 WIB) and live (bundle `index-B45VuQG9.js`). The live account
> `aside-spekin@yraveragehub.io` got its one-time set-password link via the owner API; nothing else is open. If main moved, merge
> `origin/main` into the branch (never force-push), keep screen S76 unless main took it (then take the lock's
> `next`), and rerun: `npm run gate` (exit 0), `npm run harness S76` and `npm run harness S62` against a sample-mode
> `npm run dev`, and the shared check (`docs/handoff/gaps-canvas-parity.md` has the command).

## What was chosen, and why

Solvarium's approach: e-mail + password stored as a slow hash (`server/auth.mjs`, scrypt), set or reset through a
one-time link that works once (`password_resets`, token stored hashed, 60 minutes). Its one-time signed ticket
(`server/signin-ticket.mjs`) is for a hand-off between two apps, not for a bot. So Spekin gets the same shape:

- A **Samples only** person may get a **Password link** (People and access, owner only). One-time, 30 minutes,
  only its SHA-256 kept, token after `#` so no server logs it; a new link replaces the old one.
- `/set-password` (S76, outside the sign-in gate) spends it once: 404 unknown, 410 used or expired, 422 weak.
  Password rule is Solvarium's (16+, or 10+ with three classes). Stored as Argon2id.
- The password signs in with the e-mail, typed into the **Code** field, through the same door and lockout as a code
  (5 wrong tries in 15 minutes lock the e-mail; 10 bad tries per device at the gate).
- A password never signs in a person with full access (checked in `sign_in`, a planted hash is ignored), and a
  full person cannot get a link (422 `not_samples`). **Remove password** ends the sessions at once.

A long-lived token was the other option; a password is closer to Solvarium and fits the existing form.

| Part | Where | Status |
|---|---|---|
| Board S76 `setlink`, `setpass` (F683, F684) | `docs/design/spekin-canvas/boards-real.mjs` | done `9f9f838`, renumbered `33a5218`, `1da895f` |
| Core: password, setup link, clear, sign-in | `crates/spekin-core/src/people.rs` | done `261ddcf` |
| Server: `/api/people/setup`, `/setup/redeem`, `/password/clear`; `SPEKIN_PUBLIC_URL` | `crates/spekin-server/src/people.rs` | done `261ddcf` |
| Gate: `POST /__spekin/set-password` | `apps/web/gateway/tailnet-gate.ts` | done `261ddcf` |
| UI: Password link, Remove password, link card, `/set-password` | `apps/web/src/auth/` | done `261ddcf` |

Screen numbers: PR #187 drew S73 (and F681, F682) and main's Item 94 took S73 to S75, so this board is **S76**
(lock `next` S77). PR #187 must renumber its S73 when it rebases.

## Evidence (13 Dec 2026)

- `npm run gate` exit 0 on `795949a`: vitest 700/700, Rust 907 passed 0 failed, clippy `-D warnings`, canvas lint 53
  boards / 285 states, contracts current. State gate S76 2/2, S62 6/6. Shared check: lock PASS (64 screens),
  202 PASS / 0 FAIL / 83 SKIP.
- Preview A (this branch alone): https://enricos-mac-mini.tail314bf8.ts.net:8462, data `~/.spekin-preview-item92`
  (its own people file, not the live one). A temporary Samples only person, fresh browser contexts: link card with
  the full link; the page drops the token from the address; password set; the link again gives 410, an unknown one
  404; two more fresh browsers sign in with the password (scope samples), sample page 200 with no sideways scroll,
  403 on `/api/projects`, a real project, a write, `/api/people`, `/l/milestonium`, `/settings/people`; Remove
  password gives 401 to the open session and the password stops working; five wrong tries lock (429); probe
  removed; 0 page errors. A full person gets 422 `not_samples` for a link.
- Preview B (this branch + PR #187 head `c49ed9c`, merged locally only, commit `0487dd0` in worktree
  `item92-pr187-preview`, not pushed): https://enricos-mac-mini.tail314bf8.ts.net:8463, data
  `~/.spekin-preview-item92-pr187`. Same proof, all pass. `aside-spekin@yraveragehub.io` is on its list as Samples
  only.
- Previews run as `npm run app -- --prod` with `SPK_WEB_PORT`/`SPK_API_PORT` 5462/8862 and 5463/8863, logs in each
  data folder, served with `tailscale serve --bg --https=8462|8463` (tailnet only). Stop: `tailscale serve --https=8462 off`
  and stop the `run.mjs` process for that port.

## Live data

`aside-spekin@yraveragehub.io` (a domain that receives no mail) was added to the live people file on 13 Dec 2026 as
Samples only, through /settings/people. Its one-time code was never read. It has no password until this PR is
merged and deployed.

## After the owner merges and deploys

1. Optional: set `SPEKIN_PUBLIC_URL=https://spekin.tail314bf8.ts.net` in the live service's environment so the
   card shows the full link. Without it the card shows `/set-password#t=…`; put `https://spekin.tail314bf8.ts.net`
   in front.
2. On the Mac: http://127.0.0.1:5173/settings/people › the `aside-spekin@yraveragehub.io` row › **Password link** ›
   **Copy link**.
3. Send the link to the Aside bot (it works once and for 30 minutes, so a message is acceptable; the password never
   travels).
4. The Aside bot opens it in its isolated profile, generates a strong password, sets it, and stores it only in Aside
   Vault, entry `spekin.tail314bf8.ts.net` (user `aside-spekin@yraveragehub.io`).
5. Each run: open https://spekin.tail314bf8.ts.net, E-mail `aside-spekin@yraveragehub.io`, the password in **Code**,
   Sign in. Revoke any time with **Remove password** (or Pause / Remove).

## Not checked

- The live service itself (draft PR, no deploy by the worker).
- Phone width of `/set-password` beyond the shared gate CSS (the page reuses the S62 gate layout).

## Live (merged `861c542`, deployed)

- https://spekin.tail314bf8.ts.net serves `assets/index-B45VuQG9.js` (HTTP 200).
- Live proof with a temporary Samples only person in fresh contexts (removed afterwards): link once, then 410;
  unknown link 404; password set; two fresh browsers sign in with it (scope samples); a real project, `/api/projects`,
  a write, `/api/people`, `/l/milestonium` and `/settings/people` give 403; Remove password gives 401 and the
  password stops working; five wrong tries lock (429); 0 page errors. The live service has no `SPEKIN_PUBLIC_URL`,
  so the owner's card shows `/set-password#t=…`; put `https://spekin.tail314bf8.ts.net` in front.
- The one-time link for `aside-spekin@yraveragehub.io` was made through `POST /api/people/setup` on 127.0.0.1 and
  passed to the coordinator for the Aside bot. If it expires unused, make a new one with Password link on that row.

