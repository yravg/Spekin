# OpenDesign parity (29 Nov 2026)

## Continue prompt

> Repo yravg/Spekin, branch main. Read AGENTS.md, then this file, then docs/research/opendesign-copy-audit.md.
> OpenDesign source: `~/Developer/github/nexu-io/open-design` at `556ccc524a80` (the audit says how to clone it).
> Goal: everything in OpenDesign's app is in Spekin, copied from OpenDesign's code (owner: "don't reinvent the wheel"), except the items in audit sections B and C.
> Next step: OD-C8 (Spekin cloud; then capture the Invite dialog and Share to community with `node tools/canvas/capture-od.mjs`), OD-C10 (star count). OD-C9 (canvas boards S42 to S47) is done. OD-C1 to OD-C7 are mounted on branch od-c-mount; the owner answers D-OD-2 and D-OD-GSAP.
> Checks: `npm run gate` exit 0; `npm test` (web) passes; with `npm run app` running, `node tools/e2e/live/od-c.mjs` prints "all checks passed".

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
| OD-C8 | Spekin cloud, "our version" of OpenDesign's (owner item 4): sign-in (device flow), workspaces and invites, credits, Share to community. OpenDesign reaches its cloud through a closed-source CLI (VELA_BIN); Spekin replaces that CLI with its own shim and service. Protocol: docs/research/opendesign-cloud-protocol.md | daemon parsers in apps/daemon/src/integrations/vela*.ts | OD-C1 | open |
| OD-C9 | Canvas: one board per mounted screen, its states captured from the live app (no hand drawing), with a sample workspace name (never the owner's) | tools/e2e/out/od-c-*.png show the states | OD-C1..C7 | done, part open (PR od-c9-canvas): boards S42 Create (4 states), S43 Design systems (4), S44 Plugins (4), S45 and S46 Settings (5 + 5), S47 Community and search (4) = 26 states, F545 to F572, PNGs in docs/design/spekin-canvas/project/od/. Capture tool tools/canvas/capture-od.mjs (isolated HOME so no cloud session; every PNG scanned for names, e-mail, home path, tokens; this machine's home folder in the Spekin MCP command becomes ~). Live-only states are skipped by the sample harness via tools/harness/live-only.json (R9 in check:rules guards it). Not captured: the Invite dialog and Share to community (need a signed-in workspace, OD-C8), Recent folders (needs a used folder), the real workspace name (no cloud, so none shows; there is nothing to rename) |
| OD-C10 | GET /api/github/spekin in the Rust server: OpenDesignGithubRepoResponse for yravg/Spekin, cached hourly | packages/contracts/src/api/github.ts | none | open |

Canvas: each card ends with its board drawn from the ported screen (states from OpenDesign's own UI), so the canvas never runs ahead of the code with a design of our own.

## Owner decisions (29 Nov 2026, after the audit)

- Audit C2 (vendor logos), C3 (brand-named design systems), C5 (community pets) and C7 (skills without their own licence) may be used.
- C7: skills sync and update from their upstream sources. Tool: tools/od/sync.mjs (PR #96): status, update, skills --check-updates.
- C8 (plugin example media): checked in docs/research/opendesign-example-media.md (PR #96): 32 use, 116 use with notice, 234 replace.
- B (OpenDesign's cloud): build Spekin's own version that works the way OpenDesign's does (OD-C8).

## Open decisions

- **D-OD-2: who owns "/" and "/projects" in live mode.** (a) OpenDesign's Home and All projects (SPEKIN_OD_HOME=1); S27 becomes a Spekin view inside it. (b) Spekin's S27 keeps them and OpenDesign's Home opens at /create. Built as (b) because it is reversible (OD-A1 worker's advice); one setting switches to (a). Recommendation: (a), since Spekin is an upgraded OpenDesign, once OD-A2 is planned around it.
- **D-OD-GSAP:** 18 plugin examples ship gsap.min.js under GSAP's Standard licence, which bars use in no-code animation tools without Webflow's written consent. Accept the risk, or swap to an MIT animation library before Spekin ships motion examples. Recommendation: swap before shipping.

## How the mount works (any agent)

`npm run app` (live mode) builds OpenDesign's web page once per OpenDesign commit into node_modules/.cache/spekin-od-web and serves it for OpenDesign's URLs (/create, /design-systems, /plugins, /settings, /community, /projects/<id>, ...). OpenDesign's code is never edited; every build-time rewrite is in apps/web/od-app/rules.ts and pinned by apps/web/src/od-mount.test.ts. It runs on OpenDesign's React 18 in its own page; Spekin stays on React 19. Sample mode, the harness and CI never load it. Live proof: run `npm run app`, then `APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c.mjs` (needs claude on PATH for OpenDesign's onboarding test).

## Not checked

- Licence of each of the 136 skills without a licence file (audit C6), and the 201 plugin example media folders (C8).
- Whether `packages/components` pulls in anything outside Apache-2.0.
- Remix Icon font licence version in `public/remixicon.*`.
