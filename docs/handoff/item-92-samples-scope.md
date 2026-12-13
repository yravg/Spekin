# Item 92: samples-only access (a least-rights test account)

## Continue prompt

> Repo yravg/Spekin, branch `main` (work branch `yravg/item-92-aside-bot`). Read `AGENTS.md`, then this file.
> Item 92 is built, on main and live (`750ee6a`, `5b153cd`, `c5b06de`). Nothing is left to build. If the owner asks
> for more (for example letting a samples person read the skills list on the Specification stage), change
> `samplesOnly()` in `apps/web/gateway/tailnet-gate.ts` and add a case to `apps/web/src/tailnet-gate.test.ts`
> ("a person added as Samples only"). Checks that must pass: `npm run gate` (exit 0), `npm run harness S62` against a
> sample-mode `npm run dev` (6/6), and a live check like the one below.

## What it is

The owner approved (13 Dec 2026) a test account for the Aside bot that can take comparison screenshots without seeing
the owner's real projects. Each person in People and access now has an access scope:

- **Full** (no `scope` in `people.json`, so every older file is unchanged): everything except People and access, as before.
- **Samples only (read-only)** (`"scope": "samples"`): the two sample projects `meranti-yard` and `meranti-live`,
  read-only. A scope this version does not know reads as samples, never as full.

| Part | Where | Status |
|---|---|---|
| Board state `S62:samples` (F680): Access choice, Access column, the code card marks the access | `docs/design/spekin-canvas/boards-real.mjs` | done `750ee6a` |
| `Person.scope`, `Scope::parse`, `SessionWho`, `SAMPLE_PROJECTS` | `crates/spekin-core/src/people.rs` | done `5b153cd` |
| `POST /api/people { email, scope? }` (422 `bad_scope`), `/api/people/session` returns `{ email, scope }` | `crates/spekin-server/src/people.rs` | done `5b153cd` |
| Gate: a samples person gets the app code, `/p/<sample>/…` pages and GETs under `/api/projects/<sample>` (with or without `/od`); `/` goes to `/p/meranti-yard/planning`; everything else 403 `samples_only` (writes, `/l/*`, `/spekin`, `/settings/*`, real projects, every list, `/api/links`, `/api/skills`, sockets, previews of other projects); `/api/people` stays 403 for everyone remote | `apps/web/gateway/tailnet-gate.ts` | done `5b153cd`, `c5b06de` |
| `/settings/people`: Access choice when adding, Access column | `apps/web/src/auth/PeopleScreen.tsx` | done `5b153cd` |

## Evidence (13 Dec 2026)

- `npm run gate` exit 0: vitest 681/681, Rust 873 passed 0 failed, clippy `-D warnings` clean, canvas lint 52 boards / 283 states, contracts current.
- S62 state gate 6/6 (`samples` 0 % pixels). Shared yravg-extensions canvas check: 195 PASS, 0 FAIL, 88 SKIP (S62 6/6).
- Live, https://spekin.tail314bf8.ts.net at `c5b06de`, with a temporary samples-only person added and removed through
  `/settings/people` (code kept in memory only): sign-in lands on `/p/meranti-yard/planning`; 6 sample pages 200 with
  no sideways scroll at 1440 and 390 px; sample reads 200; a write, `/l/milestonium`, `/spekin`, `/settings/people`, a
  real project (page, `/api` and `/od/api`), `/api/projects`, `/od/api/projects`, `/api/links` and `/api/people` all 403;
  after removal the session gets 401; 0 page errors.

## Known limits

- On `/p/meranti-yard/spec` the Skills panel asks `/api/skills`, which a samples person may not read (403, so the
  panel is empty for them). Owner's call whether the skills list may be shown; default is least rights.
- Creating a person always makes a code; only the owner sees it, once, on `/settings/people` on the Mac that runs Spekin.

## Steps for the owner: add the Aside account

1. On the Mac that runs Spekin, open http://127.0.0.1:5173/settings/people.
2. Under **Access**, press **Samples only (read-only)**.
3. Type the address `<your-gmail-name>+aside-spekin@gmail.com` and press **Add and make a code**.
4. The code shows once, marked "Samples only · read-only". Press **Copy code**, paste it straight into Aside's vault, press **Done**.
5. Aside, in its own browser profile: open https://spekin.tail314bf8.ts.net, enter the e-mail and code, tick stay signed in
   (30 days). It lands on Meranti Yard Planning.
6. Later: **New code** keeps the access and signs Aside out; **Pause** or **Remove** stop it at once.
