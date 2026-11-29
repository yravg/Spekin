# OpenDesign: what we can copy, and what we cannot (29 Nov 2026)

Owner direction, 29 Nov 2026: "Don't reinvent the wheel, just use directly what is there. Tell me what you can't copy from OpenDesign, as a list I can learn about on another harness."

**Source checked:** github.com/nexu-io/open-design, `main` at `556ccc524a80` (29 Nov 2026), app version 0.27.3, root licence Apache-2.0.
Local copy (code only, no media): `~/Developer/github/nexu-io/open-design`. To make it again on any machine:

```sh
git clone --depth 1 --filter=blob:limit=2m --no-checkout https://github.com/nexu-io/open-design.git
cd open-design && git sparse-checkout set --no-cone '/*' '!*.webp' '!*.png' '!*.jpg' '!*.mp4' '!*.gif' '!*.mov' && git checkout
```

Apache-2.0 lets us copy, change and ship the code if we keep the licence, the copyright lines and a NOTICE entry, and mark changed files (section 4). It gives **no** right to OpenDesign's names, logos or marks (section 6), and it only covers what OpenDesign owns. Anything they bundled from someone else keeps that party's terms.

## A. Can copy directly (with a NOTICE entry)

| What | Where in OpenDesign | Notes |
|---|---|---|
| Web UI components and CSS modules: Home, entry rail, composer, mode picker, working-directory picker, design systems, plugins, skills, settings, community view, invite dialog, search, quick switcher | `apps/web/src/components/` (326 files) | React. A few use `next/*` imports; Spekin runs on Vite, so those lines need small changes. |
| UI text in 20+ languages, **including Bahasa Indonesia** | `apps/web/src/i18n/locales/` (`en.ts`, `id.ts`, ...) | Saves us writing the ID strings. |
| API shapes (types) | `packages/contracts` | Source for Spekin's Rust types or TS contracts. |
| Shared UI pieces | `packages/components` | |
| Style-named design systems (about 60), each with `DESIGN.md`, `tokens.css`, `design-tokens.json`, previews | `design-systems/<name>/` | e.g. agentic, bento, brutalism, clay, editorial, glassmorphism, minimal, mono, neobrutalism, paper, retro, warm-editorial. List in C3. |
| Skills that carry an MIT or Apache licence file (69) | `skills/*/LICENSE` | Keep each licence file and author line. |
| Design and deck templates with MIT licence | `design-templates/` | Keep the licence file. |
| Official plugins (expert suites), atoms, scenarios | `plugins/_official/` | Check the examples' media one by one (C8). |
| Albert Sans font | `apps/web/public/fonts/AlbertSans-*` | SIL Open Font License 1.1: copy with the OFL text; never sell the font on its own. |

## B. Can copy the screen, but not the service behind it

These screens are in the Apache code, but they talk to OpenDesign's own servers or accounts. We copy the UI and point it at Spekin's own service, or leave it off.

1. **AMR, OpenDesign's hosted models and credits**: login pill, balance and concurrency dialogs, plan badge, pricing links (`Amr*.tsx`, `PlanBadge`, `PersonalPlanCard`, `/api/amr`). Spekin has its own Hosted source and ledger (S36).
2. **Sign up / Sign in to OpenDesign, Invite colleagues, referral**: `CloudSignInTip`, `HomeInviteSurface`, `InviteDialog`, `ReferralEntry`, `useRegistrationInvite`. They link to open-design.ai accounts. Spekin needs its own accounts (S02) and invite API.
3. **Community gallery and Share to community**: `CommunityView`, `share-to-community/`, `/api/community`. Backed by OpenDesign's server. Spekin needs its own community store.
4. **Analytics and surveys**: `posthog-js` with OpenDesign's project key and survey ids. Never copy the key; Spekin keeps telemetry off by default.
5. **Campaigns and touchpoints**: DeepSeek, GoPlan, production and test campaigns, "What's new" feed, `repo-assets.open-design.ai`. OpenDesign marketing; leave out.
6. **Updater and release channel**: `UpdateDialog`, `UpdaterPopup`. Points at their releases.
7. **GitHub star badge**: `GithubStarBadge`, `useGithubStars`. Copy it, but point it at `yravg/Spekin`.
8. **Discord presence**: `useDiscordPresence`. Their Discord server; Spekin has none yet.

## C. Cannot copy (or not until checked)

1. **The OpenDesign name, logo, wordmark, app icon and "Official" badge.** `public/logo*.svg`, `brand-icon.svg`, `app-icon.svg`, `official_badge.svg`, `PlanWordmark`. Apache section 6: no trademark rights. Every "OpenDesign" in copied text becomes "Spekin".
2. **Logos of other companies' agents and models.** `public/agent-icons/*.svg` (claude, codex, gemini, copilot, cursor-agent, kimi, qwen, grok-build, ...) and `public/model-icons/`. These are the vendors' trademarks, not OpenDesign's to license. Show the name as text, or follow each vendor's own brand rules.
3. **Brand-named design systems (about 90 of 153).** Folders named after companies or products, with their colours, logos and brand descriptions: airbnb, airtable, apple, arc, binance, bmw, bmw-m, bugatti, cal, canva, cisco, claude, clickhouse, cloudflare-kumo, cohere, coinbase, composio, cursor, discord, duolingo, elevenlabs, expo, ferrari, figma, framer, github, hashicorp, huggingface, ibm, intercom, kraken, lamborghini, levels, linear-app, loom, lovable, mastercard, meta, minimax, mintlify, miro, mistral-ai, mongodb, nike, notion, nvidia, ollama, openai, opencode-ai, pacman, perplexity, pinterest, playstation, posthog, raycast, renault, replicate, resend, revolut, runwayml, sanity, sentry, shopify, slack, spacex, spotify, starbucks, stripe, supabase, superhuman, tesla, tetris, theverge, together-ai, uber, vercel, vodafone, voltagent, warp, webex, webflow, wechat, wired, wise, x-ai, xiaohongshu, zapier. The code licence does not clear the brands; our own rule (research/opendesign.md) says no brand content. Open-source systems such as ant, material and shadcn come from their own MIT or Apache projects: copy those from the original project, with its notice.
   Style-named, safe to copy: agentic, application, artistic, atelier-zero, bento, bold, brutalism, cafe, clay, claymorphism, clean, colorful, contemporary, corporate, cosmic, creative, dashboard, default, dithered, doodle, dramatic, editorial, elegant, energetic, enterprise, expressive, fantasy, flat, friendly, futuristic, glassmorphism, gradient, hud, kami, luxury, minimal, mission-control, modern, mono, neobrutalism, neon, neumorphism, paper, perspective, premium, professional, publication, refined, retro, simple, skeumorphism, sleek, spacious, storytelling, tom-modern, totality-festival, trading-terminal, urdu, vibrant, vintage, warm-editorial.
4. **Community pets.** `assets/community-pets/`: Clippit (a Microsoft character), "dario" and "yelling-dario" (drawings of a real person), 2B (a Square Enix character), Tux. Leave all out.
5. **JiduMono Pro font.** `public/fonts/JiduMonoPro-Regular.otf`: licence not found. Use JetBrains Mono (OFL), which Spekin already uses.
6. **Skills without their own licence file (136 of 171).** Some are copied from other repositories, so OpenDesign's Apache licence may not cover them. Examples found: algorithmic-art, canvas-design, brand-guidelines (Anthropic's skills repo), agent-browser (Vercel). Check where each one came from before copying; copy from the original source with its own licence.
7. **GSAP skills.** The skill text is MIT, but the GSAP library they teach is under GSAP's own no-charge licence, which is not open source. Fine to read; if Spekin ships GSAP, record its licence separately.
8. **Plugin example media.** `plugins/_official/examples/*/assets` (201 examples), some built around other brands (e.g. "motion-claude-agent-lab"). Check each before copying.
9. **Screenshots and docs media.** Many show brand UIs (the README's Stripe page). Use only for reference, never in the product.

## D. Can copy, but it breaks a Spekin house rule (owner decision)

**The engine.** Every OpenDesign screen gets its data from a local Node "daemon" (`apps/daemon`, 787 TypeScript files, about 60 API groups: projects, workspace, design-systems, plugins, memory, integrations, library, runs, routines, brands, skills, mcp, connectors, agents, ...). The licence allows copying it. Spekin's rule 6 says business rules live in the Rust core (`crates/spekin-core`), and ADRs record "OpenDesign's engine is not reused". Copying the screens "directly" without the daemon means rewriting about 60 API groups in Rust, which is the wheel again. See the decision in `docs/handoff/opendesign-parity.md`.

The desktop shell (`apps/desktop`, Electron) is in the same position: Spekin's plan is Tauri.
