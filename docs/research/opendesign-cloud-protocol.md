# OpenDesign cloud protocol (what a Spekin service must speak)

Source: `~/Developer/github/nexu-io/open-design` at commit 556ccc5.
All paths below are relative to that repo. Code only was read; nothing was run.
Status: research, not a spec. "Not found" means I looked and the code does not say.

## 0. The one thing to know first

OpenDesign has no single "cloud URL". The cloud is a product called **Vela**
(also called **AMR**). It is reached in three different ways:

1. **Through a closed-source Go binary, the Vela CLI** (`@powerformer/vela-cli`,
   env `VELA_BIN`). The daemon runs it as a child process for login, models,
   billing, collab comments, team projects, resources, shares. The CLI then
   calls Vela's HTTP API. The CLI source is not in the repo.
2. **Direct HTTP from the daemon** to the same Vela API (`/api/v1/...`), using
   the control key the CLI stored in `~/.amr/config.json`.
3. **A small legacy HTTP relay** for comments only (`OD_COLLAB_CLOUD_URL`).
   This is the only thing the repo ships a fixture for.

The web UI never talks to the cloud. It only talks to the local daemon
(`/api/...` on the daemon). So "re-pointing" means re-pointing the daemon and
the Vela CLI. Two ways to do that:

- **Option A: keep the Vela CLI, run a Vela-compatible API.** Set
  `VELA_API_URL` / `VELA_LINK_URL` (sections 2.1, 2.2). The CLI's wire format is
  not in the repo. I recovered only path names from the binary (section 2.9).
  Request/response bodies for those paths: not found.
- **Option B: replace the CLI.** Point `VELA_BIN` at a Spekin shim that prints
  the same text/JSON the daemon parses (login stdout, `model list`, `billing
  summary`, `collab ...`). The daemon-side parsers are all in this repo, so
  Option B is fully specifiable from code. Section 2.8 lists them.

Daemon-direct HTTP (section 2.2) is needed in both options.

## 1. Feature list (UI -> daemon route -> outbound call)

| Feature | Web component | Daemon route | Outbound cloud call |
|---|---|---|---|
| Sign in (device flow) | `apps/web/src/components/CloudSignInTip.tsx`, `use-cloud-sign-in.ts`, `AmrLoginPill.tsx` | `POST /api/integrations/vela/login` (`apps/daemon/src/routes/vela.ts:1490`), `.../login/cancel` (1583), `GET .../status` (1268) | spawns `vela login --completion-receipt=stdin-v1` (`integrations/vela.ts:1473`); CLI calls `/api/v1/cli/device-authorizations` |
| Sign out | AmrLoginPill | `POST /api/integrations/vela/logout` (`routes/vela.ts:1666`) | spawns `vela logout --json --expected-app-user-id .. --control-key-id ..` (1685) |
| Account / identity | AmrLoginPill, `ReferralEntry.tsx` | `GET /api/integrations/vela/status` | reads `~/.amr/config.json` (`integrations/vela.ts:454`); `GET /api/v1/me` for referral id (`routes/vela-referral.ts:51`) |
| Open console page (billing, team, usage) | AmrBalanceDialog, upgrade gates | `POST /api/amr/web-intent` (`routes/vela.ts:1109`) | `POST {api}/api/v1/auth/intents` (`integrations/vela-web-intent.ts:9`) |
| Credits / balance | `AmrBalanceDialog.tsx`, `HomeAmrBalanceGateDialogs.tsx` | `GET /api/integrations/vela/wallet` (`routes/vela.ts:1353`) | `GET {api}/api/v1/wallet/balance` (`integrations/vela-wallet.ts:136`); `vela billing summary` |
| Plan, billing, checkout | EntryNavRail, billing dialogs | `/api/workspace/billing`, `/billing/catalog`, `/billing/checkout`, `/billing/preflight`, `/billing/request-concurrency` (`routes/collab-context.ts:882-1116`) | `vela billing ...` plus two direct calls (2.2, 2.3) |
| Hosted models | model picker | `GET /api/amr/models` (`routes/vela.ts:1221`) | `vela model preset` / `vela model list --all` (`runtimes/defs/amr.ts:581,599`) |
| Running a hosted model | chat | daemon runs the `amr` agent = Vela CLI + bundled opencode | CLI calls the Link URL with the runtime key (`integrations/vela.ts:836-856`). Wire format: not found |
| Team workspaces list | team switcher in `EntryNavRail.tsx`, `collab/useWorkspaceContext.ts` | `GET /api/workspace/directory` (`routes/collab-context.ts:565`), `/context` (472), `PUT /active` (614) | `GET {api}/api/v1/workspaces` (`collab/vela-workspace-context.ts:914`) |
| Team members | `collab/team-members-store.ts` | `GET /api/workspace/members` (`routes/collab-context.ts:751`) | via CLI `collab member list` (`collab/vela-cli-collab-client.ts:154`); path `/api/v1/collab/members` (from binary) |
| Invite a colleague | `InviteDialog.tsx` | `POST /api/workspace/invite` (`routes/collab-context.ts:431`) | `POST {api}/api/v1/workspaces/{id}/invites` (`collab/invite-create.ts:76`) |
| Accept an invite | `collab/invite-continuation.ts` | `POST /api/workspace/invite/continue` (`routes/collab-context.ts:403`) | `POST {api}/api/v1/workspace-invites/continuations/{nonce}/consume` (`collab/invite-continue.ts:59`) |
| Referral | `ReferralEntry.tsx`, `ReferralNotice.tsx` | `GET /api/integrations/vela/referral-summary` and `.../referral-account` (`routes/vela-referral.ts:15`) | `GET {api}/api/v1/referrals/me`, `GET {api}/api/v1/me` |
| Registration invite (new-account banner) | `useRegistrationInvite.tsx`, `HomeInviteSurface.tsx` | no own route; rides in `GET /api/integrations/vela/status` as `registrationInvite` | stored by the CLI in `~/.amr/config.json` (`integrations/vela.ts:261,521`) |
| Team projects / shared files | project views, `FileSyncBadge.tsx` | `/api/workspace/projects/team`, `/api/workspace/resources/...`, `/api/projects/:id/collab/*` (`routes/collab-sync.ts`) | `vela team-projects ...`, `vela collab ...`, `/api/v1/resources/*`, `/api/v1/team-projects/*` |
| Comments sync, presence | `PresenceBar.tsx`, comment UI | `/api/projects/:id/collab/*`, `routes/collab-presence.ts` | `vela collab comment ...`, `vela collab presence ...`; legacy HTTP relay (2.4) |
| Realtime team events | `collab/workspace-events.ts` | `GET /api/workspace/events` (SSE, `routes/collab-context.ts:512`) | SSE `GET {api}/api/v1/collab/events` (`collab/vela-workspace-context.ts:529`) |
| Public share of a file/project | share menu | `POST /api/projects/:id/files/*/publish-public` (`routes/collab-sync.ts:1368`), `GET /api/projects/:id/share-state` (1797) | `vela share publish/resume-existing/...` (`collab/vela-share-publish.ts:65`, `vela-share-binding.ts:48`); `/api/v1/collab/shares` |
| Community gallery (list, detail, remix) | `CommunityView.tsx`, `CommunityTemplatePreview.tsx` | `GET /api/plugins` (local catalog) | **no cloud call**. Catalog comes from a GitHub raw registry (2.6) |
| Community publish ("Share to OpenDesign") | `components/share-to-community/shareToCommunityPrompt.ts` | none; it is an agent prompt | **no cloud call**. The agent runs `gh` and opens a PR against `nexu-io/open-design` (prompt text, lines 13-30) |
| Message center / touchpoints | message center | `/api/integrations/vela/message-center*`, `/api/touchpoints/*` (`routes/vela.ts:1382-1475`) | `{api}/api/v1/message-center/*`, `{api}/api/v1/touchpoints*` (`routes/vela.ts:414,638`) |
| Telemetry | analytics provider | `/api/analytics/*` (`routes/telemetry.ts:159-322`) | PostHog, Langfuse relay, Vela telemetry (2.7) |
| What's new card | Home | `GET /api/whats-new` (`routes/whats-new.ts:13`) | `GET https://whatsnew.open-design.ai/whats-new.json` |
| Desktop auto-update | desktop app | none (Electron main process) | `GET https://releases.open-design.ai/{channel}/latest/metadata.json` |

## 2. Outbound protocol

### 2.1 Base URLs and how each is set

| Thing | Env var / constant | Default | File:line |
|---|---|---|---|
| Vela control API (`{api}`) | `VELA_API_URL`, or `apiUrl` in `~/.amr/config.json` profile, or endpoint binding | `https://amr-api.open-design.ai` | `integrations/vela.ts:538,872,903` |
| Vela Link (model runtime, `{link}`) | `VELA_LINK_URL`, or stored `linkUrl` | prod `https://amr-link.open-design.ai`; test `https://vela-link.powerformer.net`; feature-test `https://amr-feature-link.powerformer.net`; local `http://localhost:18081` | `integrations/vela.ts:844-847` |
| Vela web console (`{web}`) | `OD_VELA_WEB_URL`, `OD_VELA_WEB_URLS` (JSON map by profile) | `https://open-design.ai/cloud` (only if a profile env is set); test `https://open-design.powerformer.net/cloud`; local `http://localhost:5173` | `integrations/vela-console-origin.ts:22-27,62-82` |
| Profile | `OPEN_DESIGN_AMR_PROFILE` (also `VELA_PROFILE`): `prod`, `test`, `feature-test`, `local` | `prod` | `integrations/vela-profile.ts:3-4` |
| All three at once | `OPEN_DESIGN_AMR_ENDPOINT_BINDING` (JSON: `profile`, `apiUrl`, `linkUrl`, `webUrl`, `credentialScope`) | none | `integrations/amr-endpoint-binding.ts:9-30,63-65` |
| Vela CLI binary | `VELA_BIN` | bundled package | `runtimes/executables.ts:17` |
| Config home of the CLI | `AMR_HOME` | `~/.amr` | `integrations/vela.ts:446-455` |
| Public share viewer origin | `OD_SHARE_VIEWER_URL`, `OD_SHARE_VIEWER_URLS` (https only, origin only) | AMR reports it; share URL shape is `{viewer}/cloud/artifact/{projectId}/{slug}` | `integrations/share-viewer-origin.ts:63-72`; `packages/contracts/src/api/share.ts:25-30` |
| Legacy comment relay | `OD_COLLAB_CLOUD_URL`, `OD_COLLAB_CLOUD_TOKEN` | unset = off | `integrations/collab-cloud.ts:31-33` |
| Transport switches | `OD_WORKSPACE_CONTEXT_SOURCE=vela`, `OD_COLLAB_TRANSPORT`, `OD_TEAM_PROJECTS_TRANSPORT`, `OD_RESOURCE_TRANSPORT` (`vela-cli`) | unset | `collab/vela-cli-collab-client.ts:538-548`; `apps/packaged/src/workspace-team.ts:27-44` |

Credentials. The CLI stores a **control key** (control-plane API) and a **runtime
key** (Link) per profile in `~/.amr/config.json`. File shape the daemon reads:
`{ pendingRevocations?, profiles: { <profile>: { pendingLogin?, controlKeyId?,
registrationInvite?, controlKey?, runtimeKey?, apiUrl?, linkUrl?, user? } } }`
with `user = { id, email, name?, image?, plan?, balanceUsd? }`
(`integrations/vela.ts:410-427,246-259`). Env overrides `VELA_CONTROL_KEY` and
`VELA_RUNTIME_KEY` also work (`integrations/vela.ts:831-836,866-870`).

### 2.2 Direct HTTP the daemon makes to `{api}` (all with `Authorization: Bearer <controlKey>`)

Timeouts are 8-10 s unless noted. Unknown fields are ignored; required fields
are listed.

**GET `/api/v1/wallet/balance`** (`integrations/vela-wallet.ts:136`)
- Response: `{ "balanceUsd": "12.34", "updatedAt": "<iso>" }`.
- `balanceUsd` must be a string matching `^\d+(\.\d+)?$` (line 40). Else invalid.
- 401/403: shown as "unavailable"; the session is NOT expired (comment at 143-147).
- Other non-2xx: "upstream" error; a cached value is reused. Cache 8 s.

**GET `/api/v1/workspaces`** (`collab/vela-workspace-context.ts:914`)
- Response: `{ "items": [ WorkspaceDirectoryItem ] }`.
- Item (lines 198-223): `workspaceId`, `workspaceName`, `workspaceMemberId` (required, non-empty strings);
  `workspaceType` in `personal|team`; `role` in `owner|admin|member`;
  `memberStatus` in `active|removed`; `lifecycleState` in
  `active|billing_past_due|locked|deleting|deleted`; optional `memberCount`
  (int >= 0), `isDefault` (true), `workspaceIconKey`.
- If any row is malformed the whole list is rejected as 502 (lines 949-953).
- 401/403 marks the local login as expired (lines 925-940).

**GET `/api/v1/workspaces/current`** with header `x-vela-workspace-id: <id>`
(`collab/vela-workspace-context.ts:366`). Optional. Only used to read
`memberCount`. Any failure is ignored.

Rich workspace context (also the invite-consume response body), lines 117-165:
`workspaceId`, `workspaceMemberId`, `workspaceType`, `role`, `memberStatus`,
`lifecycleState`, `providerMode` (`platform_credits|personal_byok`) all required.
Optional: `billingState` (`free|active|past_due|canceled|inactive|locked`),
`planId`, `seatSummary`, `permissions`, `billingRecovery`, `memberCount`,
`lastActiveWorkspaceId`. If `permissions` is missing the daemon derives it.

**POST `/api/v1/workspaces/{workspaceId}/invites`** (`collab/invite-create.ts:76`)
- Headers: `content-type: application/json`, optional `Idempotency-Key`.
- Body: `{ "invitedEmail": "a@b.c", "role": "admin"|"member" }`.
- Success needs `{ inviteId | id: string, deliveryStatus: "sent" }`.
  `deliveryStatus` `pending` -> error `delivery_pending`; `delivery_failed` ->
  `delivery_failed`; anything else -> `create_invalid_response` (lines 92-117).
  So **the service must send the invite e-mail itself and report `sent`.**
- Error body `{ code | error: string }`. Codes the UI understands
  (`packages/contracts/src/api/workspace-invites.ts:34-69`): `already_member`
  (alias `invite_existing_member`), `active_pending_invite` (alias
  `invite_duplicate`), `workspace_seat_limit_reached`,
  `workspace_subscription_seat_allocation_unavailable`. Anything else becomes
  `create_<httpStatus>`. Network failure becomes `create_unreachable` (502).
- Daemon route also checks the caller: needs `permissions.canInviteMembers`;
  only an `owner` may invite an `admin` (`routes/collab-context.ts:445-449`).

**POST `/api/v1/workspace-invites/continuations/{nonce}/consume`**
(`collab/invite-continue.ts:17,59`), bearer only, no body.
- Response: `{ "workspaceMemberId": string, "currentWorkspaceContext": <rich context> }`.
- Non-2xx becomes `continuation_<status>`. Invite error codes defined in
  `workspace-invites.ts:248-262`: `invite_expired` (410), `invite_consumed`,
  `workspace_seat_limit_reached`, `workspace_subscription_locked`,
  `workspace_not_found`, `workspace_forbidden`.
- Deep link that starts it on the desktop:
  `opendesign://workspace/invite/continue?workspace_id=..&member_id=..&invite_id=..&nonce=..`
  (`workspace-invites.ts:79-83,318-323`). The page that builds it is on `{web}`
  (the invite accept page). Its code is not in this repo.

**GET `/api/v1/referrals/me`** (`routes/vela-referral.ts:51`), `redirect: "error"`, 10 s.
- Response, validated by `parseReferralSummary`
  (`packages/contracts/src/api/referral.ts:56-80`): `serverTime` (iso),
  `campaignStatus` (`active|ended`), `canShare` (bool),
  `shareBlockReason` (`null|free|cap_reached|ended|restricted`), `inviteUrl`
  (null or http/https URL), numbers `inviterIssuedCount`, `inviterRewardLimit`,
  `inviteeIssuedCount`, `availableCardCount`, `invitee` (null or `{ status`
  in `registered|pending|issued|expired|ineligible|review`, `purchaseDeadline`,
  `dueAt` (iso or null) `}`).
- Rules: if `canShare` then `campaignStatus=active`, `shareBlockReason=null`,
  `inviteUrl` set, `inviterIssuedCount < inviterRewardLimit`. If not `canShare`,
  `shareBlockReason` must be non-null. Else the daemon answers 502.
- No session: daemon answers 401 `vela_control_key_required` without calling out.

**GET `/api/v1/me`** (`routes/vela-referral.ts:52-56`): only `{ "id": string }` (1-128 chars) is read.

**POST `/api/v1/auth/intents`** (`integrations/vela-web-intent.ts:9`), 10 s
- Body `{ "target": "<console path>" }`. Allowed targets: dashboard, billing,
  settings, account, team, wallet, billing-records, usage-records,
  subscription, workspace, api-keys, usage (+ sub-path/query).
- Response `{ "intentId": string }`. Daemon returns `{ url: "{web}/login?intentId=<id>" }`.
- 401 -> `amr_login_required`; other non-2xx -> `amr_web_intent_unavailable`.

**GET `/api/v1/workspaces/{id}/billing/funding-check[?modelId=]`**
(`integrations/vela-billing.ts:207-212`). Optional pre-send funding check.
Needs an explicit `fundingCheck` result or it is ignored. 401/403 is an
authorization failure.

**POST `{api}/api/v1/analytics/events`** (`integrations/vela.ts:159,1959`), no auth,
1.5 s timeout. Body `{ events: [ { common, payload } ] }`. Fire and forget.
URL override: `OPEN_DESIGN_AMR_ANALYTICS_URL` (`integrations/vela.ts:2067`).

**POST `/api/v1/open-design/telemetry`** (`langfuse-trace.ts:2745`)
- Headers: bearer, `Content-Type: application/json`, `Idempotency-Key`.
- Success is **202** with a JSON `receipt`. Used only while signed in, unless
  `OPEN_DESIGN_VELA_TELEMETRY` is `0|false|off|no` (`langfuse-trace.ts:~503`).

**Pass-through proxies.** `routes/vela.ts:315` proxies
`/api/integrations/vela/api-proxy/api/v1/*` to the **hard-coded**
`https://amr-api.open-design.ai` (line 88). Message center goes to
`{api}/api/v1/message-center/...` (line 414) and touchpoints to
`{api}/api/v1/touchpoints[/runtime]...` (line 638). Their bodies: not read.

### 2.3 Direct HTTP to `{link}`

**GET `/billing/request-concurrency`** (`integrations/vela-billing.ts:130`)
- Headers: `authorization: Bearer <runtimeKey>`, `x-vela-workspace-id: <id>`. 400 ms timeout.
- Advisory only. 401/403 raises an authorization error; anything else is ignored.
- Response shape: `parseRequestConcurrency` (same file). Not traced further.

The model calls themselves (chat completions through Link) are made by the CLI.
Not found in this repo.

### 2.4 Legacy comment relay (`OD_COLLAB_CLOUD_URL`)

File: `integrations/collab-cloud.ts`. Auth: `Authorization: Bearer <OD_COLLAB_CLOUD_TOKEN>`
if set (line 502). Timeout 8 s. Error body `{ error: string, message?: string }`;
the daemon throws `CollabCloudError(status, code)` (lines 515-538). 304 is honoured on pull.
Used only when the Vela CLI transport is off (`server.ts:4573`).

| Method + path | Body / query | Response | Line |
|---|---|---|---|
| `PUT /teams/{teamId}/members/{memberId}` | `{ displayName, role }` | `{ member }` | 553 |
| `GET /teams/{teamId}/members` | | `{ members: [...] }` | 565 |
| `POST /teams/{teamId}/projects/{projectId}/comments` | `{ comment, idempotencyKey?, historicalAuthorMemberId? }` | `{ seq, authorKey? }` or `{ author: { authorKey } }` | 583 |
| `GET /teams/{teamId}/projects/{projectId}/comments?sinceSeq=N` | `If-None-Match` optional | `{ comments, latestSeq }`, `ETag`, or 304 | 646 |
| `GET /api/v1/collab/projects/{projectId}/comments?mode=snapshot\|incremental&limit=&authorKinds=member[&pageToken=][&resumeToken=]` | | paged envelope (below) | 614 |

Paged envelope (`collab-cloud.ts:91-122`): `comments` (items or tombstones
`{id, projectId, seq, deleted:true}`), `hasMore`, `complete`, `nextPageToken`,
`resumeToken`, `scopeToken`, `watermarkSeq`, `scanThroughSeq`, `handoff`,
`streamEpoch`, `latestSeq`, `nextSeq`, `snapshotAt`. Error codes `INVALID_CURSOR`,
`CURSOR_STALE`, `SCOPE_CHANGED` mean "rebuild from snapshot". The comment at
`server.ts:4623` says the HTTP relay has **no** paged route, so the paged call is
Vela-only.

A working reference of the first four routes is
`tools/serve/src/collab-cloud-fixture.ts` (388 lines, in-memory, bearer auth).

### 2.5 Device-flow login (how sign-in really works)

1. Web calls `POST /api/integrations/vela/login` (`providers/daemon.ts:1484`).
2. Daemon spawns `vela login --completion-receipt=stdin-v1` headless
   (`integrations/vela.ts:1473`). Env passed includes `VELA_API_URL`, profile, attribution.
3. The CLI opens the browser itself. Its stdout must contain exactly
   (`integrations/vela.ts:347-370`):
   ```
   Open this URL to continue:
   <activation-url>

   Code: <user-code>
   ```
   and on stderr, if the browser failed: `could not open browser automatically`.
4. Daemon replies 202 with `activationUrl`, `userCode`, `browserOpenFailed`,
   `authAttemptId` and stage info. 409 = a login is already running.
5. Web polls `GET /api/integrations/vela/status` every 2 s
   (`components/amrLoginPolling.ts:3`), for at most 16 min (15 min device TTL + 1 min, lines 9-10).
6. The CLI exits after the user approves in the browser; it wrote the keys into
   `~/.amr/config.json`. Status then returns `loggedIn: true`,
   `sessionState: "authenticated"`, `user`, optional `account { plan, balanceUsd }`,
   `consoleOrigin`.
7. Fallback: if the direct connection to `amr-api.open-design.ai` fails, the daemon
   retries through a local proxy (`routes/vela.ts:1520-1545`).

CLI endpoints seen in the binary: `POST /api/v1/cli/device-authorizations`,
`/api/v1/cli/device-authorizations/outcome`, `/api/v1/cli/logout`. Bodies: not found.
The activation page lives on `{web}` and is not in this repo.

Token storage: plain JSON file `~/.amr/config.json` (or `AMR_HOME`). The web app
stores no token. It stores only UI flags in `localStorage`
(e.g. `od.entry.cloudSignInTip.dismissed`, `od.collab.pendingInviteContinuation`).

### 2.6 Community gallery

Not a cloud API. The daemon builds its plugin catalog from marketplace manifests
fetched over HTTPS from GitHub raw (`plugins/marketplaces.ts:77-98`):

`https://raw.githubusercontent.com/{repo}/{ref}/{path}/{registryId}/open-design-marketplace.json`

- Defaults: repo `nexu-io/open-design`, ref `main`, path `plugins/registry`.
- Override: `OD_MARKETPLACE_REPO`, `OD_MARKETPLACE_REPO_REF`,
  `OD_MARKETPLACE_REGISTRY_PATH`, or the whole base with `OD_MARKETPLACE_REGISTRY_BASE_URL`.
- Registry ids in repo: `official`, `community` (`plugins/registry/*/open-design-marketplace.json`).
- Manifest: `{ specVersion, name, version, owner, trust, metadata, plugins: [ { name, title, version, source, publisher, capabilitiesSummary, description, tags, homepage, ... } ] }`.
- Public URL bases the daemon also accepts as equal to registry ids:
  `https://open-design.ai/marketplace`, `https://open-design.ai/plugins` (`marketplaces.ts:80-81,122-132`).
- "Remix" = `POST /api/projects` locally (`CommunityView.tsx` comments, lines 146-160). No cloud call.
- "Publish" = agent opens a GitHub PR (section 1). Spekin can replace it with an
  upload endpoint, but that is new UI work, not a protocol match.
- Plugin preview images: `https://repo-assets.open-design.ai/plugin-previews`
  (`plugins/plugin-preview-bakes.ts:23`). Style catalog images: `.../style-catalog/v1/`
  (`apps/web/src/runtime/visual-style-catalog.ts:118`).
- `GET /api/community/discord` (`routes/open-design-public-metadata.ts:58`): upstream host not found.

### 2.7 Telemetry and other phone-home

- **PostHog.** Key and host come from env `POSTHOG_KEY`, `POSTHOG_HOST`, read by
  the daemon and handed to the web via `GET /api/analytics/config`
  (`routes/telemetry.ts:210-247`). No key = disabled (`analytics.ts:254`). Needs
  user consent in app config (`routes/telemetry.ts:218-219`). No `phc_` literal
  is in `apps/` or `packages/` source; the key is injected at pack time
  (`apps/packaged/src/sidecars.ts:738-747`, `tools/pack/src/config/index.ts:123-124`).
- **Langfuse relay.** `OPEN_DESIGN_TELEMETRY_RELAY_URL` or `LANGFUSE_PUBLIC_KEY` +
  `LANGFUSE_SECRET_KEY` (+ `LANGFUSE_BASE_URL`) (`langfuse-trace.ts:440-476`).
  Known relays: `https://telemetry.open-design.ai/api/langfuse` and
  `https://telemetry-test.open-design.ai/api/langfuse` (`integrations/telemetry-relay.ts:1-4`).
- **Vela telemetry** while signed in (2.2).
- **Attribution ledger.** `OD_ATTRIBUTION_LEDGER_URL` / `OD_ATTRIBUTION_LEDGER_TOKEN`,
  default `https://download.open-design.ai/api/attribution` (`routes/attribution.ts:16,95-96`).
- **What's new.** Default `https://whatsnew.open-design.ai/whats-new.json`; override
  `OD_WHATS_NEW_URL` (`services/whats-new.ts:30,53`). Release channels only unless overridden.
- **Updater (desktop only).** `https://releases.open-design.ai/{channel}/latest/metadata.json`
  (`apps/desktop/src/main/updater/config.ts:41,118`). Env prefix `OD_UPDATE_*` (lines 22-31).
  An origin override env: not found.

### 2.8 What the daemon expects from the Vela CLI (for Option B)

The daemon calls `runVelaCommand(args)` (`integrations/vela-command.ts`) and
parses stdout JSON. Commands seen in code:

- `login --completion-receipt=stdin-v1` (text, 2.5); `logout --json [--retry-pending | --expected-app-user-id X --control-key-id Y]`.
- `model preset --format json` and `model list --all --format json`. Output
  `{ "source": "preset"|"remote", "data": [ { "id", "enabled"?, "default"?, ...price fields } ] }`
  (`runtimes/defs/amr.ts:136-169`). A wrong `source` is an error.
- `billing summary --format json` -> `{ membershipTier, balances: { totalAvailableCredits, subscriptionCredits, rechargeCredits }, creditsPerUsd, balanceUsd, subscriptionStatus, availableActions[] }` (`integrations/vela-billing.ts:492-517`).
- `billing workspace-balance --workspace-id X --format json` -> `{ workspaceId, workspaceMemberId, balanceUsd, billingScopeVersion: 2, ... }` (line 520+).
- `billing preflight|funding-check|checkout ...` (lines 152, 439).
- `collab member list`, `collab comment ...`, `collab presence ...`, `collab sync-digest`
  (`collab/vela-cli-collab-client.ts:138-353`).
- `team-projects ...` (`collab/authorized-team-project-pull.ts:358`).
- `share publish|resume-existing|...` (`collab/vela-share-*.ts`).
- Resource blobs/manifests (`collab/vela-cli-resource-adapter.ts`).
- Image/video/audio media commands (`media/vela.ts`); not needed for the flows asked.

Redacted in logs: `--display-name --name --email --activity-json --metadata-json`
(`vela-command.ts:18-24`).

### 2.9 Vela API paths found only inside the CLI binary (v0.1.11, darwin-arm64)

From `strings` on `node_modules/.pnpm/@powerformer+vela-cli-darwin-arm64@0.1.11/.../bin/vela`.
Names only, no bodies. Treat as a hint list for Option A.

```
/api/v1/cli/device-authorizations            /api/v1/cli/device-authorizations/outcome
/api/v1/cli/logout                           /api/v1/me
/api/v1/billing/summary                      /api/v1/billing/recoveries
/api/v1/models                               /v1/models   (Link)
/api/v1/collab/members   /api/v1/collab/members/me   /api/v1/collab/shares
/api/v1/collab/shares/complete               /api/v1/collab/projects/...
/api/v1/team-projects/                       /api/v1/workspaces/.../presence/heartbeat
/api/v1/resources   /api/v1/resources/blobs/{uploads,uploads/commit,downloads,find-missing}
/api/v1/resources/manifests/                 /api/v1/traces/spans
/api/v1/open-design/runs/perform             /api/v1/analytics/events
/api/v1/media/{images,videos,audio,uploads,assets,models,stock/search}...
```

### 2.10 Realtime

- **SSE** `GET {api}/api/v1/collab/events?codingPlanUsageEvents=1`
  (`collab/hub-events-subscriber.ts:468-472`). Headers: bearer, `x-vela-workspace-id`,
  `accept: text/event-stream`. Frames used: `ready` (JSON `{ workspaceId, workspaceMemberId?, capabilities[], ...listener status }`),
  `heartbeat`, `source-status`, `access-revoked`, `workspace-directory-changed`
  (`{ workspaceId, change, at? }`), `workspace-event` (lines 554-720). A watchdog aborts
  on missed heartbeats. Required capability names: not enumerated here.
- The daemon also polls as a floor (about 15 s, `server.ts:8285-8296`). So SSE is optional; correctness does not depend on it.
- Browser side: the daemon re-serves its own SSE at `/api/workspace/events`
  (`routes/collab-context.ts:512`); payload types `team-projects-changed`,
  `members-changed`, `workspace-context-changed`, `billing-changed`.

## 3. What happens when the cloud is unset ("off" mode)

Checked in code:

- **Legacy relay.** `OD_COLLAB_CLOUD_URL` unset -> `createCollabCloudClientFromEnv`
  returns `null`; every caller no-ops (`collab-cloud.ts:31-32,670-678`;
  `server.ts:4573`). The collab service is built only if a client exists (`server.ts:4614`).
- **Workspace context.** `OD_WORKSPACE_CONTEXT_SOURCE` not `vela` -> a dev stub
  provider returns `null` unless `OD_DEV_WORKSPACE_CONTEXT` JSON is set
  (`collab/workspace-context.ts:326-348`; `vela-workspace-context.ts:983-991`).
  A `null` context means the project is personal and `collabEnabled` is false in
  the web (`apps/web/src/comments/comment-authority.ts:41-69`).
- **Vela transports.** Packaged builds turn them on only if the profile is
  `prod|test|feature-test` **and** a web origin is injected
  (`apps/packaged/src/workspace-team.ts:27-44`). Otherwise the env is `{}` and the
  comment says the build "degrades to local-only".
- **No Vela binary.** `GET /api/integrations/vela/status` returns
  **503 `{"error":"amr-runtime-unavailable"}`** (`routes/vela.ts:1276-1279`).
  The message center treats that as "not logged in" (`apps/web/src/message-center-client.ts:109-116`);
  `fetchVelaLoginStatus` returns `null` on any non-OK (`providers/daemon.ts:1408`).
- **No web console origin.** Status has no `consoleOrigin`; `/api/amr/web-intent`
  answers 401 `amr_login_required` (`routes/vela.ts:1115`). The web falls back to the
  hard-coded dashboard URL (section 5).
- **No PostHog key.** `/api/analytics/config` returns `enabled:false` (`analytics.ts:254`).
- **No relay or Langfuse env.** No telemetry sink (`langfuse-trace.ts:7` header comment).
- **What's new** is `null` off release channels without `OD_WHATS_NEW_URL` (`services/whats-new.ts:53-57`).

Not checked line by line: which exact web components hide versus show a
disabled state when status is `null`. I did not trace each of CloudSignInTip,
AmrLoginPill and the team switcher. Check that with a browser run before
promising "hidden".

Important trap: if the Vela binary is present and no `VELA_API_URL` is set, the
daemon **defaults to `https://amr-api.open-design.ai`** (`integrations/vela.ts:538,872,903`).
So a true Spekin "off" mode is "no `VELA_BIN`, no `OD_COLLAB_CLOUD_URL`, no
`OD_WORKSPACE_CONTEXT_SOURCE`", not "env unset with the CLI bundled".

## 4. Minimum endpoint set for a Spekin service

Assumes Option A or B with the daemon-direct calls kept as in 2.2.
"R" = required for the flow to work end to end. "O" = optional.

### 4.1 Sign in
| Endpoint | Need | Note |
|---|---|---|
| Device flow: `POST /api/v1/cli/device-authorizations`, `.../outcome` | R (Option A) | Bodies not found. Under Option B the shim does this itself |
| Activation page on `{web}` (shows code, approves) | R | Not in repo. Spekin must build it |
| Login stdout format (2.5) | R | Exact text lines |
| `~/.amr/config.json` with `controlKey`, `runtimeKey`, `apiUrl`, `linkUrl`, `user` | R | Written by the CLI or shim |
| `POST /api/v1/cli/logout` | O | Without it logout leaves `pendingRevocations` and retries (`routes/vela.ts:1262`) |
| `GET /api/v1/me` | R for referral id only | `{ id }` |
| `POST /api/v1/auth/intents` + `{web}/login?intentId=` | O | Only for "open console" links |

### 4.2 Invite a colleague
| Endpoint | Need |
|---|---|
| `GET /api/v1/workspaces` (directory, shape in 2.2) | R. Without a `team` workspace row no invite UI works |
| `POST /api/v1/workspaces/{id}/invites` with real e-mail send and `deliveryStatus:"sent"` | R |
| Accept page on `{web}` that ends in the `opendesign://workspace/invite/continue?...` deep link | R |
| `POST /api/v1/workspace-invites/continuations/{nonce}/consume` | R |
| Members list (`collab member list` or `/api/v1/collab/members`) | R for the members panel. Shape: not found. The legacy relay shape `GET /teams/{t}/members -> { members }` is in `collab-cloud.ts:565` |
| `GET /api/v1/workspaces/current` | O |
| SSE `/api/v1/collab/events` | O (poll fallback exists) |
| `GET /api/v1/referrals/me` | O. A non-2xx makes the daemon answer an error (`referral_summary_unavailable`); how the UI then hides the card was not traced |

### 4.3 Community list / publish / use
| Piece | Need |
|---|---|
| Static `open-design-marketplace.json` files served over HTTPS, base set by `OD_MARKETPLACE_REGISTRY_BASE_URL` | R for list/detail/use (2.6) |
| Plugin sources the manifests point at (`source` like `github:owner/repo@ref/path`; fetched via `api.github.com/repos/.../contents`, `plugins/installer.ts:333`) | R for install |
| Preview image host (`repo-assets...`) | O, but images break |
| Publish endpoint | **Not part of OpenDesign.** Publish is a GitHub PR. Spekin would need its own |

### 4.4 Credits balance
| Endpoint | Need |
|---|---|
| `GET /api/v1/wallet/balance` -> `{ balanceUsd: "x.y", updatedAt }` | R for the balance pill/dialog |
| `GET /api/v1/billing/summary` (via CLI `billing summary`) | R for plan and credit breakdown in status |
| `vela billing workspace-balance` (path not found) | O, team wallet |
| `GET {link}/billing/request-concurrency` | O (advisory, ignored on failure) |
| `GET /api/v1/workspaces/{id}/billing/funding-check` | O |
| Models: `model preset` / `model list --all` (`GET /api/v1/models`) | R to pick a hosted model |
| Chat/completions on Link with the runtime key | R to actually spend credits. Format: not found |
| `POST /api/v1/analytics/events`, `/api/v1/open-design/telemetry`, message-center, touchpoints | O. Failures are swallowed |

## 5. Things that cannot be re-pointed by config

Hard-coded in source. Needs a build-time rewrite (or a patch) to move to Spekin.

Daemon:
- `apps/daemon/src/routes/vela.ts:88` `AMR_API_UPSTREAM_ORIGIN = 'https://amr-api.open-design.ai'` (api-proxy path, line 315). No env.
- `integrations/vela.ts:159` analytics URL default (env override exists: `OPEN_DESIGN_AMR_ANALYTICS_URL`, line 2068).
- `integrations/vela.ts:538,872,903`, `integrations/vela-wallet.ts:13`, `langfuse-trace.ts:525`: fallback to `https://amr-api.open-design.ai`. These apply only when `VELA_API_URL` and the stored `apiUrl` are both empty, so env fixes them.
- `integrations/vela.ts:844-847` Link defaults for four profiles (env `VELA_LINK_URL` overrides).
- `integrations/vela-console-origin.ts:22,26-27` console defaults (env `OD_VELA_WEB_URL(S)` overrides). With a profile env set and no override, prod resolves to `https://open-design.ai/cloud`.
- `integrations/telemetry-relay.ts:1-7` relay URLs and legacy host.
- `routes/attribution.ts:16` (env override `OD_ATTRIBUTION_LEDGER_URL`).
- `services/whats-new.ts:30` (env override `OD_WHATS_NEW_URL`).
- `plugins/marketplaces.ts:80-81` public marketplace bases used for id matching (not env-overridable; matters only if you serve manifests from those hosts).
- `plugins/plugin-preview-bakes.ts:23`, `server.ts:3752`, `plugins/scaffold.ts:102`, `plugins/export.ts:179`, `plugins/skill-candidates.ts:359` ($schema and publisher URLs; cosmetic).
- `apps/desktop/src/main/updater/config.ts:41,118` release origin (no env name found).
- `packages/contracts/src/plugins/plugin-url.ts:19` `OPEN_DESIGN_SITE_ORIGIN`; `packages/contracts/src/api/share.ts:25-30` documents the share URL shape (comment).

Web bundle:
- `apps/web/src/runtime/amr-guidance.ts:24-25` `AMR_CONSOLE_URL = https://open-design.ai/cloud/dashboard?source=open_design`; line 103 test URL `open-design.powerformer.net`. These are fallbacks; the daemon's `consoleOrigin` overrides them at runtime (`amr-guidance.ts:117-135`).
- `apps/web/src/first-party-external-link.ts:1` and `providers/registry.ts:1484` host allowlists (`open-design.ai`, `www.`, `staging.`).
- `apps/web/src/runtime/visual-style-catalog.ts:118` `repo-assets.open-design.ai`.
- `apps/web/src/components/enterpriseUrl.ts:7`, `campaigns/go-plan.ts:12` (pricing), `EntryNavRail.tsx:156` (support e-mail), `sketch-model.ts:70`, `LibrarySection.tsx:1146`.

Other:
- `plugins/registry/official/open-design-marketplace.json`: 69 entries each with `"url": "https://open-design.ai"` plus `$schema`. Data; rewrite at serve time.
- `clipper/` extension: `content.js:243`, `manifest.json:38`.
- `tools/release/src/catalog/export.ts:35`, `tools/release/src/storage/dsh-bootstrap-bundle.ts:13`.
- PostHog: **no `phc_` key literal found in source.** Key and host are injected at pack time via `POSTHOG_KEY`/`POSTHOG_HOST` (`apps/packaged/src/sidecars.ts:738-747`, `tools/pack/src/config/index.ts:123-124`). Not set = analytics off. Sourcemap upload uses `POSTHOG_CLI_*` (`tools/pack/src/config/index.ts:147-172,450-456`); pack-time only.
- Inside the closed Vela CLI binary: `https://amr-api.open-design.ai` and `https://search.parallel.ai/mcp` appear as literals (from `strings`). The first is overridden by `VELA_API_URL`; the second is a third-party search MCP, not checked.

## 6. Open questions to settle before building

1. **Option A or B.** A needs the bodies of the CLI endpoints in 2.9, which are not in the repo. Capture them by running the real CLI against a logging proxy (`VELA_API_URL=http://localhost:PORT`). B needs only code that is already here.
2. **Who builds `{web}`.** Activation page, invite accept page, console dashboard, share viewer (`/cloud/artifact/{projectId}/{slug}`). None of this is in the repo.
3. **E-mail delivery** for invites is the service's job (`deliveryStatus: "sent"`).
4. **Community publish** has no cloud protocol to match. Decide whether Spekin keeps the GitHub PR path or adds its own.
5. **Which web components hide** when status is `null` (section 3, not traced).
6. **License of the Vela CLI** package: not checked. Shipping a shim (Option B) avoids the question.
