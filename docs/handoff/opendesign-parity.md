# OpenDesign parity (29 Nov 2026)

## Continue prompt

> Repo yravg/Spekin, branch main. Read AGENTS.md, then this file, then docs/research/opendesign-copy-audit.md.
> OpenDesign source: `~/Developer/github/nexu-io/open-design` at `556ccc524a80` (the audit says how to clone it).
> Goal: everything in OpenDesign's app is in Spekin, copied from OpenDesign's code (owner: "don't reinvent the wheel"), except the items in audit sections B and C.
> Next step: D-OD-1 is decided (ADR 0009). After OD-A1 (daemon runs, docs/handoff/real-app.md), port the missing screens as cards OD-C1 to OD-C7 below, one per pull request, copying OpenDesign's components; draw each on the canvas from the ported screen.
> Checks: `npm run gate` exit 0; `npm run harness` all states pass; NOTICE has an OpenDesign entry for every copied file group.

## Status

| Item | State | Evidence |
|---|---|---|
| Gap list from the owner's 10 OpenDesign screenshots | done | table below |
| What we can and cannot copy | done | docs/research/opendesign-copy-audit.md |
| D-OD-1 engine decision | done (owner, 29 Nov): OpenDesign daemon now, Rust port behind a parity gate | docs/adr/0009-opendesign-engine.md, docs/handoff/real-app.md (cards OD-A, OD-B) |
| Port the screens | open | next step |
| Canvas boards for the ported screens | open | waits on the port; the first hand-drawn attempt was dropped (owner, 29 Nov: use OpenDesign directly) |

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
| OD-C1 | Workspace rail and top bar: search, Home, Community, All projects, Design systems, Plugins, Settings; Recent projects collapsible with run state; invite card; GitHub stars (yravg/Spekin) and Invite | EntryNavRail, entry-nav-rail/, ProjectRunStatusIcon, GithubStarBadge, InviteDialog | OD-A1 | open |
| OD-C2 | Home composer: "What would you like to create?", rotating placeholder, + menu, design system button, agent chip, Working directory (Choose folder, Recent folders), kinds and More menu, "Let's create X", template chip, examples | HomeView, HomeHero, home-hero/, ComposerPlusMenu, ComposerModePicker, WorkingDirPicker, RecommendedStartRegion, ExamplesTab | OD-A1, OD-C1 | open |
| OD-C3 | Design systems page: Your systems, presets (style-named only, audit C3), search, Create, empty state, detail and menu | DesignSystemsTab, DesignSystemsSection, DesignSystemCreateHero, DesignKitView, DesignSystemKitPreview | OD-A1 | open |
| OD-C4 | Plugins page: Expert suites and Skills, official and Personal, kind chips, search, Install or Try it, Add (folder, zip, GitHub, marketplace), detail | PluginsView, plugins-home/, PluginDetailView, MarketplaceView, SkillsSection | OD-A1 | open |
| OD-C5 | Settings: Back to home; Models and providers (Local CLI: installed CLIs with version, model, Test, auth hint with copy and rescan; Available CLIs; Memory model; Advanced proxy and custom paths; API providers), General, Instructions and rules, Memory, Media providers, Spekin MCP, Privacy, About. Vendor logos as text (audit C2) | SettingsDialog, AgentDiagnosticRow, MemoryModelInline, MemorySection, McpClientSection, PrivacySection, byok/ | OD-A1 | open |
| OD-C6 | Community page and Share to community, on Spekin's own store (audit B3) | CommunityView, share-to-community/ | OD-A1, a Spekin community API | open |
| OD-C7 | Search palette and quick switcher across projects, design systems, plugins, settings | ProjectSearchModal, QuickSwitcher | OD-C1 | open |

Canvas: each card ends with its board drawn from the ported screen (states from OpenDesign's own UI), so the canvas never runs ahead of the code with a design of our own.

## Not checked

- Licence of each of the 136 skills without a licence file (audit C6), and the 201 plugin example media folders (C8).
- Whether `packages/components` pulls in anything outside Apache-2.0.
- Remix Icon font licence version in `public/remixicon.*`.
