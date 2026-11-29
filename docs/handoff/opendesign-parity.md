# OpenDesign parity (29 Nov 2026)

## Continue prompt

> Repo yravg/Spekin, branch main. Read AGENTS.md, then this file, then docs/research/opendesign-copy-audit.md.
> OpenDesign source: `~/Developer/github/nexu-io/open-design` at `556ccc524a80` (the audit says how to clone it).
> Goal: everything in OpenDesign's app is in Spekin, copied from OpenDesign's code (owner: "don't reinvent the wheel"), except the items in audit sections B and C.
> Next step: the owner answers D-OD-1 below. Then port the screens in the gap table, one screen per pull request, and draw each on the canvas from the ported screen.
> Checks: `npm run gate` exit 0; `npm run harness` all states pass; NOTICE has an OpenDesign entry for every copied file group.

## Status

| Item | State | Evidence |
|---|---|---|
| Gap list from the owner's 10 OpenDesign screenshots | done | table below |
| What we can and cannot copy | done | docs/research/opendesign-copy-audit.md |
| D-OD-1 engine decision | open (owner) | below |
| Port the screens | open | waits on D-OD-1 |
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

## Open decision

**D-OD-1: how to bring in OpenDesign's engine.** Every OpenDesign screen reads from its Node daemon (about 60 API groups). Spekin's rule 6 puts business rules in the Rust core.

1. **Copy the screens and the daemon (recommended).** The OpenDesign daemon runs beside the Rust core as Spekin's local engine for what OpenDesign already does (projects outside the stages, design systems, plugins, skills, agent CLIs, memory, MCP). The Rust core keeps what only Spekin does (the eight stages, spec revisions, proposals, ledger, hand-off). Fastest to full parity, nothing rewritten. Needs a new ADR that changes rule 6 for this engine.
2. **Copy the screens, rewrite the daemon's API in Rust.** Keeps rule 6, but about 60 API groups are written again: the wheel the owner asked us not to reinvent.
3. **Fork: Spekin becomes OpenDesign plus the eight stages.** Simplest copy, but the 163 built and checked Spekin states would be redone on OpenDesign's shell.

## Not checked

- Licence of each of the 136 skills without a licence file (audit C6), and the 201 plugin example media folders (C8).
- Whether `packages/components` pulls in anything outside Apache-2.0.
- Remix Icon font licence version in `public/remixicon.*`.
