# OpenDesign parity (29 Nov 2026)

## Continue prompt

> Repo yravg/Spekin, branch main. Read AGENTS.md, then this file, then docs/research/opendesign-copy-audit.md.
> OpenDesign source: `~/Developer/github/nexu-io/open-design` at `556ccc524a80` (the audit says how to clone it).
> Goal: everything in OpenDesign's app is in Spekin, copied from OpenDesign's code (owner: "don't reinvent the wheel"), except the items in audit sections B and C.
> Next step: OD-C8 phase 2 (workspaces and invites, runs that spend credits, console pages; see the OD-C8 section; then capture the Invite dialog and Share to community with `node tools/canvas/capture-od.mjs`), OD-C10 (star count). OD-C8 phase 1 and OD-C9 (canvas boards S42 to S47) are done. The owner answers D-OD-2 and D-OD-GSAP.
> Checks: `npm run gate` exit 0; `npm test` (web) passes; with `npm run app` running, `node tools/e2e/live/od-c.mjs` and (with SPEKIN_VELA_OPEN_BROWSER=0) `node tools/e2e/live/od-c8.mjs` print "all checks passed".

## Status

| Item | State | Evidence |
|---|---|---|
| Gap list from the owner's 10 OpenDesign screenshots | done | table below |
| What we can and cannot copy | done | docs/research/opendesign-copy-audit.md |
| D-OD-1 engine decision | done (owner, 29 Nov): OpenDesign daemon now, Rust port behind a parity gate | docs/adr/0009-opendesign-engine.md, docs/handoff/real-app.md (cards OD-A, OD-B) |
| Mount OpenDesign's screens (OD-C1 to OD-C7) | done, part open (see cards) | branch od-c-mount on od-a1-engine; apps/web/vite-od.ts, od.html, od-app/; live proof tools/e2e/live/od-c.mjs: all checks pass, 0 page errors |
| Canvas boards for the mounted screens | done, part open | OD-C9 below: boards S42 to S47, 26 captured states; the hand-drawn attempt was dropped (owner, 29 Nov: use OpenDesign directly) |

## Gap list: OpenDesign items Spekin does not have yet

Spekin today: S27 Projects home (rail with Home, Projects, Usage, Settings, Recent; composer "Describe what you want to build"; start chips; recent strip), S36 Models and usage (inside a project), S40 Skills (inside a project), S14 Design system (one project's kit). Settings and Usage in the rail only record a click; they open nothing.

| OpenDesign item (screenshot) | OpenDesign source | Spekin now |
|---|---|---|
| Rail: search, Home, Community, All projects, Design systems, Plugins, Settings | `EntryNavRail.tsx`, `entry-nav-rail/` | Home, Projects, Usage, Settings only |
| Rail: Recent projects, collapsible, with run state (running, failed, idle) | `ProjectRunStatusIcon.tsx`, `EntryNavRail` | list with stage dots, not collapsible |
| Rail: invite card with Sign up / Sign in; Discord, X and mail links | `CloudSignInTip`, `HomeInviteSurface` | missing |
| Top bar: GitHub stars, Invite | `GithubStarBadge`, `InviteDialog` | missing |
| Home: invite banner; "What would you like to create?"; rotating placeholder | `HomeView`, `HomeHero`, `home-hero/` | different heading, no banner, fixed text |
| Composer: + menu, design system button, agent chip with state | `ComposerPlusMenu`, `DesignSystemPicker`, `InlineModelSwitcher` | + adds screenshots only; no design system button |
| Composer: Working directory, Choose folder, Recent folders | `WorkingDirPicker.tsx`, `/api/recent-dirs` | missing |
| Kinds: Prototype, Motion design, Slide deck, More (Document, Image, Website clone, HyperFrames, WebGL, Live artifact, Video, Audio); "Let's create Prototype" | `ComposerModePicker.tsx`, `creation-type-order.ts` | missing |
| Template chip in the composer and example list under it | `RecommendedStartRegion`, `ExamplesTab`, `/api/prompt-templates` | missing |
| Design systems page: Your systems, Official presets, search, Create, empty state | `DesignSystemsTab.tsx`, `DesignSystemCreateHero` | missing (S14 is per project) |
| Preset browser and detail: identity, logo, typography, ... menu | `DesignSystemsSection`, `DesignKitView`, `DesignSystemKitPreview` | missing |
| Plugins page: Expert suites and Skills, official and Personal, kind chips, search, Install or Try it, Add | `PluginsView.tsx`, `plugins-home/`, `PluginDetailView`, `MarketplaceView` | S40 skills inside a project only |
| Settings: Back to home; Models and providers, General, Instructions and rules, Memory, Media providers, MCP, Privacy, About | `SettingsDialog.tsx`, `*Section.tsx` | missing |
| Models and providers: Local CLI and API providers; installed CLIs with version, model, Test, auth hint with copy and rescan; Available CLIs (17); Memory model; Advanced: proxy and custom paths | `SettingsDialog`, `AgentDiagnosticRow`, `MemoryModelInline`, `byok/` | S36 has Hosted, Local CLI (6 agents), API inside a project |
| Community page | `CommunityView.tsx` | missing |

## Decision

D-OD-1 is ADR 0009 (owner, 29 Nov): OpenDesign's daemon runs now as the engine (`vendor/open-design`, card OD-A1), and is ported to Rust later behind a parity gate (OD-B). The cards in docs/handoff/real-app.md make Spekin's existing screens real. The cards below add the OpenDesign screens Spekin does not have yet. Same rules: copy OpenDesign's components, CSS and i18n (`id.ts` too); leave out audit sections B and C; NOTICE entry per copied group.

## Cards: OpenDesign screens Spekin is missing

| Card | What | OpenDesign source | Needs | State |
|---|---|---|---|---|
| OD-C1 | Workspace rail and top bar: search, Home, Community, All projects, Design systems, Plugins, Settings; Recent projects collapsible with run state; invite card; GitHub stars (yravg/Spekin) and Invite | EntryNavRail, entry-nav-rail/, ProjectRunStatusIcon, GithubStarBadge, InviteDialog | OD-A1 | done, part open: star count needs GET /api/github/spekin (OD-C10); Invite and Sign in need the cloud (OD-C8) |
| OD-C2 | Home composer: "What would you like to create?", rotating placeholder, + menu, design system button, agent chip, Working directory (Choose folder, Recent folders), kinds and More menu, "Let's create X", template chip, examples | HomeView, HomeHero, home-hero/, ComposerPlusMenu, ComposerModePicker, WorkingDirPicker, RecommendedStartRegion, ExamplesTab | OD-A1, OD-C1 | done (live proof) |
| OD-C3 | Design systems page: Your systems, presets (style-named only, audit C3), search, Create, empty state, detail and menu | DesignSystemsTab, DesignSystemsSection, DesignSystemCreateHero, DesignKitView, DesignSystemKitPreview | OD-A1 | done (live proof); brand-named presets included (owner, 29 Nov) |
| OD-C4 | Plugins page: Expert suites and Skills, official and Personal, kind chips, search, Install or Try it, Add (folder, zip, GitHub, marketplace), detail | PluginsView, plugins-home/, PluginDetailView, MarketplaceView, SkillsSection | OD-A1 | done (live proof); skills register and sync: PR #96 |
| OD-C5 | Settings: Back to home; Models and providers (Local CLI: installed CLIs with version, model, Test, auth hint with copy and rescan; Available CLIs; Memory model; Advanced proxy and custom paths; API providers), General, Instructions and rules, Memory, Media providers, Spekin MCP, Privacy, About. Vendor logos as text (audit C2) | SettingsDialog, AgentDiagnosticRow, MemoryModelInline, MemorySection, McpClientSection, PrivacySection, byok/ | OD-A1 | done (live proof) |
| OD-C6 | Community page and Share to community, on Spekin's own store (audit B3) | CommunityView, share-to-community/ | OD-A1, a Spekin community API | done, part open: gallery reads OpenDesign's registry; Spekin's own registry (OD_MARKETPLACE_REGISTRY_BASE_URL) and Share are OD-C8 |
| OD-C7 | Search palette and quick switcher across projects, design systems, plugins, settings | ProjectSearchModal, QuickSwitcher | OD-C1 | mounted (OpenDesign's search and quick switcher); not checked by the live proof |
| OD-C8 | Spekin cloud, "our version" of OpenDesign's (owner item 4): sign-in (device flow), workspaces and invites, credits, Share to community. OpenDesign reaches its cloud through a closed-source CLI (VELA_BIN); Spekin replaces that CLI with its own shim and service. Protocol: docs/research/opendesign-cloud-protocol.md | daemon parsers in apps/daemon/src/integrations/vela*.ts | OD-C1 | done, part open: phase 1 (sign-in by device flow, credits balance, sign-out) works end to end against crates/spekin-cloud through crates/spekin-vela; workspaces beyond one personal workspace, invites, credit spending, console pages and Share to community are phase 2 (section below) |
| OD-C9 | Canvas: one board per mounted screen, its states captured from the live app (no hand drawing), with a sample workspace name (never the owner's) | tools/e2e/out/od-c-*.png show the states | OD-C1..C7 | done, part open (PR #100): boards S42 Create (4 states), S43 Design systems (4), S44 Plugins (4), S45 and S46 Settings (5 + 5), S47 Community and search (4) = 26 states, F545 to F572, PNGs in docs/design/spekin-canvas/project/od/. Capture tool tools/canvas/capture-od.mjs (isolated HOME so no cloud session; every PNG scanned for names, e-mail, home path, tokens; this machine's home folder in the Spekin MCP command becomes ~). Live-only states are skipped by the sample harness via tools/harness/live-only.json (R9 in check:rules guards it). Not captured: the Invite dialog and Share to community (need a signed-in workspace, OD-C8), Recent folders (needs a used folder), the real workspace name (no cloud, so none shows; there is nothing to rename) |
| OD-C10 | GET /api/github/spekin in the Rust server: OpenDesignGithubRepoResponse for yravg/Spekin, cached hourly | packages/contracts/src/api/github.ts | none | done (PR #99): crates/spekin-server/src/stars.rs, 1 h cache, stale on GitHub failure, 503 when nothing is cached; real call returned yravg/Spekin 0 stars |
| OD-C11 | Daemon messages still say "OpenDesign" (e.g. the Claude Code sign-in hint on Settings, from the daemon's diagnostics, not the web code, so the build-time rebrand in apps/web/od-app/rules.ts cannot reach it). Rebrand daemon JSON text in the /od proxy response, or accept it; vendor is never edited | apps/daemon/src (agent diagnostics) | none | open |
| OD-C12 | OpenDesign's mounted screens respect Spekin's soft delete (raised by the engine-track lead after OD-A2, #103). A guard in front of the /od proxy (apps/web/od-app/projects-guard.ts, live mode, loopback only) acts only on calls tagged x-spekin-surface: od by od-app/main.tsx: hides soft-deleted projects from both OpenDesign project lists, answers 404 when one is opened, and turns OpenDesign's Delete into Spekin's soft delete (registering an OpenDesign-only project first). Fails closed (503) if the Rust list cannot be read. Spekin's own S27 client is untagged, so its Recently deleted still works | daemon DELETE /api/projects/{id} is permanent and never called from these screens | OD-A2 | done: tests src/od-projects-guard.test.ts (11), live proof tools/e2e/live/od-c12.mjs all checks pass |
| OD-C13 | OpenDesign's Delete dialog works signed out (found by the OD-B2 worker). Signed out, OpenDesign has no workspace context, so its useProjectDeleteFlow marks the public-share check failed without asking and Delete stays disabled. A build-time rewrite (apps/web/od-app/rules.ts) treats no workspace as 0 public links: Spekin cannot publish links yet and its delete is soft (OD-C12). The guard also maps share-state 409 WORKSPACE_IDENTITY_REQUIRED to never shared (SPEKIN_CAN_SHARE in projects-guard.ts). Remove both when OD-C8 phase 2 adds sharing. A test now fails if any build-time rewrite stops matching the pinned OpenDesign code | upstream errs on purpose so an unread share is never shown as 0 | OD-C12 | done: tests od-projects-guard (14), od-mount (10); live proof od-c12.mjs 17/17 through the real dialog, cloud off, fresh data; od-c.mjs passes |

Canvas: each card ends with its board drawn from the ported screen (states from OpenDesign's own UI), so the canvas never runs ahead of the code with a design of our own.

## OD-C8 Spekin cloud, phase 1 (29 Nov 2026)

Owner, 29 Nov: "Have our version follow how open-design do". OpenDesign's screens are mounted unchanged; only the cloud behind them is Spekin's.

**How it works (Option B of docs/research/opendesign-cloud-protocol.md).** OpenDesign's daemon reaches its cloud through the `vela` CLI named by `VELA_BIN` plus a few direct calls to `VELA_API_URL`. In live mode `VELA_BIN` is `target/debug/spekin-vela` (crates/spekin-vela, a Rust stand-in for the CLI) and `VELA_API_URL` is Spekin cloud (crates/spekin-cloud, its own small Axum service on 127.0.0.1:8791). Rules (user codes, expiry, email and password checks, the balance from the credit ledger) are in `crates/spekin-core/src/cloud.rs`.

| Daemon side (fixed by OpenDesign) | Spekin side |
|---|---|
| `POST /api/integrations/vela/login` spawns `<VELA_BIN> login --completion-receipt=stdin-v1`; parses `Open this URL to continue:` / URL / `Code: XXXX-XXXX`; stderr `could not open browser automatically` | spekin-vela asks spekin-cloud `POST /api/v1/cli/device-authorizations`, prints those lines, opens the browser (unless `SPEKIN_VELA_OPEN_BROWSER=0`), polls `POST /api/v1/cli/device-authorizations/{id}/outcome` |
| completion receipt: `OPEN_DESIGN_AMR_AUTH_COMPLETION\tstdin-v1`, then `...\tcredentials_persisted`, daemon writes `credentials_accepted` / `credentials_rejected` on stdin | spekin-vela writes `$AMR_HOME/config.json` (profile `prod`: controlKey, controlKeyId, runtimeKey, apiUrl, linkUrl, user), mode 0600; puts the old file back on reject; prints `...\tcancelled` when the person refuses |
| activation page (not in OpenDesign's repo) | `GET/POST /activate` on spekin-cloud: local accounts, email + password (Argon2id), Sign in / Create account / This was not me |
| `/vela/status` reads the config file, then `<VELA_BIN> billing summary --format json` for `account { plan, balanceUsd }` | `GET /api/v1/billing/summary`: no `membershipTier` (= Free), `balanceUsd` |
| `/vela/wallet` calls `GET {VELA_API_URL}/api/v1/wallet/balance` with the control key | `{ balanceUsd, updatedAt }` |
| workspace directory `GET {api}/api/v1/workspaces` (rail and Settings) | one personal workspace per account, role owner |
| message centre `GET {api}/api/v1/message-center/messages`; referral card `GET {api}/api/v1/referrals/me` | no messages; no referral campaign (`campaignStatus: "ended"`) |
| `<VELA_BIN> logout --json --expected-app-user-id X --control-key-id Y`, `logout --retry-pending --json` | revokes the key on spekin-cloud (`POST /api/v1/cli/logout`), clears the profile, queues `pendingRevocations` when the cloud is down |
| `<VELA_BIN> model preset / model list --all --format json`, `--version` | empty catalogs (`{ source, data: [] }`) in phase 1 |

The CLI-to-cloud bodies are Spekin's own (vela's are closed source); only the daemon-to-CLI side has to match OpenDesign, and it does without any change to vendor/.

**Balance (phase 1).** Every account starts with 1000 credits = $10.00 (`STARTING_CREDITS`, `CREDITS_PER_USD = 100` in spekin-core) and reads it through the credit `Ledger` (person cap minus used and held). Nothing spends credits yet, so the balance is that fixed starting amount.

**Why a separate crate and service, not routes in spekin-server.** OpenDesign's cloud is a separate service from its local engine, and Spekin cloud will be hosted on its own later; keeping it apart keeps the cloud's accounts and keys out of the local API (which holds project data and has its own store and hardening), lets `SPEKIN_CLOUD=off` remove it completely, and lets the shim's integration test start the real service in-process.

**Wiring (tools/app/lib.mjs, tested in tools/app/lib.test.mjs).** Live mode builds `spekin-cloud` and `spekin-vela`, starts the cloud (`SPEKIN_CLOUD_PORT`, default 8791; accounts in `$SPEKIN_DATA/cloud/cloud.json`, passwords and keys hashed) and gives the daemon `VELA_BIN`, `VELA_API_URL` and `OD_VELA_WEB_URL` (the console origin) on loopback and `AMR_HOME=$SPEKIN_DATA/cloud/amr`, so the daemon never reads `~/.amr`. Every inherited `VELA_*`, `AMR_HOME`, `OD_VELA_WEB_URL(S)`, `OPEN_DESIGN_AMR_*`, `OD_COLLAB_CLOUD_URL`, `OD_WORKSPACE_CONTEXT_SOURCE` is dropped. `SPEKIN_CLOUD=off`: no cloud and no `VELA_BIN` (vela/status answers 503 `amr-runtime-unavailable`, checked live), and `VELA_API_URL=http://127.0.0.1:9` so a real vela found on PATH has nowhere to go.

**Live proof** (`tools/e2e/live/od-c8.mjs`, 29 Nov, ports 9290/9287/5279/9291, fresh data folder): 25 checks, "all checks passed": vela/status 200 with console origin on loopback; Settings "Sign up / Sign in" -> "Signing in…"; activation page on Spekin cloud with the code filled in; a fictional account created; vela/status authenticated with the new user and `balanceUsd "10.00"`; the callout goes; OpenDesign's account card shows the email, Free and "Allowance $10.00"; vela/wallet available 10.00; /create has no "Account connection interrupted"; Sign out with OpenDesign's confirm dialog signs out; 0 page errors; no unexpected HTTP errors. Screenshots: tools/e2e/out/od-c8-*.png (not committed). Run: `SPEKIN_VELA_OPEN_BROWSER=0 npm run app`, then `APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c8.mjs` (claude on PATH for OpenDesign's first-run CLI test).

**Hard-coded in OpenDesign, not re-pointed (vendor is not edited; none needed a rewrite in rules.ts).**
- `routes/vela.ts:88` `AMR_API_UPSTREAM_ORIGIN = https://amr-api.open-design.ai`, used by `/api/integrations/vela/api-proxy/*`. Only the login proxy fallback uses it, and that fallback is skipped whenever `VELA_API_URL` is set (`withDefaultVelaApiUrl`), which live mode always does. The route itself still exists in the daemon.
- `integrations/vela.ts` fallbacks to `https://amr-api.open-design.ai` (`readVelaApiContext`, `readRawVelaControlApiContext`, `registrationInviteUsesStoredControlSource`) and the built-in Link URLs per profile: all unused because `VELA_API_URL` is set and the profile stores `apiUrl` and `linkUrl`.
- `integrations/vela-console-origin.ts` public origins: unused because `OD_VELA_WEB_URL` is set.
- Web `apps/web/src/runtime/amr-guidance.ts:24` `AMR_CONSOLE_URL = https://open-design.ai/cloud/dashboard`: the fallback when vela/status has no `consoleOrigin`; Spekin always sends one, so links go to Spekin cloud.
- Marketplace and community data carry open-design.ai `url` fields (OD-C6).

**Phase 2 (open).** Console pages on Spekin cloud (OpenDesign's "Manage" and "Upgrade" open `<cloud>/dashboard` and plan pages, which answer 404 in phase 1); teams, workspace members and invites (`vela team-projects`, `vela collab`, `/api/v1/workspaces/*`); credits that are spent (model catalog, `vela agent run` through Spekin's Link, billing preflight and workspace snapshots: `/od/api/workspace/billing/preflight` answers 503 and `/od/api/amr/models` is an empty catalog); Share to community and Spekin's registry; password reset and email verification; rate limits and TLS before the cloud leaves loopback. The daemon logs "authoritative Team resource listing is unavailable" while signed in (team resource reconciler; phase 2).

**Not checked.** Windows (the shim's browser opening and the 0600 file mode are Unix-tested only); a hosted (non-loopback) cloud; a real vela binary on PATH with `SPEKIN_CLOUD=off` (covered only by the env test).

## Owner decisions (29 Nov 2026, after the audit)

- Audit C2 (vendor logos), C3 (brand-named design systems), C5 (community pets) and C7 (skills without their own licence) may be used.
- C7: skills sync and update from their upstream sources. Tool: tools/od/sync.mjs (PR #96): status, update, skills --check-updates.
- C8 (plugin example media): checked in docs/research/opendesign-example-media.md (PR #96): 32 use, 116 use with notice, 234 replace.
- B (OpenDesign's cloud): build Spekin's own version that works the way OpenDesign's does (OD-C8).

## Open decisions

- **D-OD-2 (decided by the owner, 30 Nov 2026): (a).** OpenDesign's Home takes "/" and its All projects takes "/projects" in live mode; S27 becomes a Spekin view inside it. Switch: make `home` default to true in apps/web/vite.config.ts (SPEKIN_OD_HOME=0 keeps the old layout) and flip the `.int-app` check in tools/e2e/live/od-c.mjs. Before flipping, the engine track moves S27 off "/" (od-a2.mjs and od-a11.mjs open "/" and expect S27). Card OD-C14.
- **OD-C14 (done, 1 Dec 2026):** D-OD-2 option (a) is the default in live mode. OpenDesign's Home owns "/" and "/projects"; Spekin's S27 Projects home moved to "/spekin" (All projects "/spekin/projects"). The address lives in apps/web/src/home-path.ts (SPEKIN_HOME); Spekin's home links (NavMark, LiveProjectShell, NotFound, SignInScreen) use it, and a Spekin route to "/" or "/projects" does a full load so OpenDesign's page answers. SPEKIN_OD_HOME=0 brings back the old layout. Sample mode, the harness and e2e:offline still keep S27 on "/". Live tests open "/spekin". Checks: vitest 703/704 (the 1 failure, fonts.test.ts on project/Index.dc.html, is already on main), tsc clean, e2e:live od-a1 to od-b7 pass (od-a11 timed out once, then passed on rerun), od-c passes, harness 163/163, e2e:sweep 163/163. Open: OD-A12 (Home previews from repo-assets.open-design.ai) matters more now that Home is at "/".
- **OD-C15 (done, part open, 1 Dec 2026):** OpenDesign's rail has a "Spekin projects" button (kanban icon, `data-testid="entry-nav-spekin"`) between Home and Community that loads Spekin's S27 at "/spekin". It is a build-time rewrite of components/EntryNavRail.tsx in apps/web/od-app/rules.ts (OpenDesign's code stays unedited), pinned by apps/web/src/od-mount.test.ts, which also fails if OpenDesign's text moves. With SPEKIN_OD_HOME=0 Spekin's router sends "/spekin" to "/" and "/spekin/projects" to "/projects", so one OpenDesign build serves both layouts. Live proof (needs a running `npm run app`): `APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c15.mjs`, screenshots tools/e2e/out/od-c15-*.png. Checks: od-c15 all pass at 1440 (between Home and Community, no overlap, opens /spekin, 0 sideways scroll) and 1024, 0 page errors; vitest 709/710 (the 1 failure is fonts.test.ts on the git-ignored local file project/Index.dc.html, not on CI); tsc, build and contracts pass; harness S27 6/6 in sample mode with /spekin -> / checked. Part open: at 1024 px OpenDesign's own rail stays under the main panel even when expanded, so Home, Community and this button cannot be clicked there (OpenDesign's layout, same before this card); at that width the only way to Spekin is typing /spekin. Not checked: SPEKIN_OD_HOME=0 in live mode, phone and tablet widths, the VPS.
- **D-OD-GSAP:** 18 plugin examples ship gsap.min.js under GSAP's Standard licence, which bars use in no-code animation tools without Webflow's written consent. Accept the risk, or swap to an MIT animation library before Spekin ships motion examples. Recommendation: swap before shipping.

## How the mount works (any agent)

`npm run app` (live mode) builds OpenDesign's web page once per OpenDesign commit into node_modules/.cache/spekin-od-web and serves it for OpenDesign's URLs (/create, /design-systems, /plugins, /settings, /community, /projects/<id>, ...). OpenDesign's code is never edited; every build-time rewrite is in apps/web/od-app/rules.ts and pinned by apps/web/src/od-mount.test.ts. It runs on OpenDesign's React 18 in its own page; Spekin stays on React 19. Sample mode, the harness and CI never load it. Live proof: run `npm run app`, then `APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c.mjs` (needs claude on PATH for OpenDesign's onboarding test).

## Not checked

- Licence of each of the 136 skills without a licence file (audit C6), and the 201 plugin example media folders (C8).
- Whether `packages/components` pulls in anything outside Apache-2.0.
- Remix Icon font licence version in `public/remixicon.*`.
