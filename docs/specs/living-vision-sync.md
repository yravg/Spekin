# Specification — Cross-Session Living Vision & Multi-Agent Artifact Sync (`S90`–`S93`, `F822`–`F841`)

- **Date:** 2026-12-19
- **Worktree:** `/Users/ricodmarlon/orca/workspaces/Spekin/living-vision-sync` (`feat/living-vision-sync` off `origin/main` `b6062fa`)
- **Playbooks:** `/spekin-mode` Stage 1 (`clarify-and-spec`) + Stage 2 (`spec-to-canvas`) + Stage 2b (`engine-and-rlvr-slice`)
- **Status:** Stage 1 Spec & Golden Vectors locked; Stage 2 Canvas drawn & linted; paused before Stage 3 (`canvas-to-app` / `spekin-build`) UI edits per `/spekin-mode` gate.

---

## 1. Problem & Product Outcome

Real product development does not happen inside a single Spekin chat box. Across an app's lifecycle, brainstorming, `/spekin-mode` specs, Before/After UI canvases, architecture refinements, and browser review findings happen across **six distinct surfaces**, both **historically** (weeks of prior sessions already on disk) and **live** (concurrent active sessions):

1. **Claude Code** (`~/.claude/projects/<project-slug>/*.jsonl` & `.claude/worktrees/*`)
2. **Orca & Sibling Git Worktrees** (`~/orca/workspaces/<App>/*` branches + Orca bot conversation threads)
3. **Antigravity (`agy` / `ant`)** (`~/.gemini/antigravity/brain/*` walkthroughs, plans, and session logs)
4. **Gemini (App & CLI)** (live `/api/mcp` session pushes + `~/handoffs/*<slug>*.md` reports)
5. **Aside Browser Reviews** (`~/Documents/AsideReviews/*<slug>*/report.md`, `VERIFY-*.md`, and `yravgCapture` DOM captures)
6. **`/spekin-mode` Repo Artifacts** (`PRD.md`, `spec.md`, `docs/specs/*.md`, `docs/design/**/canvas-states.json`, `*.dc.html`, `tasks.json`, `docs/handoff/*.md`)

Today on `origin/main` (`b6062fa`), `crates/spekin-server/src/linked.rs` scans only a single linked root directory on manual **Relink**, explicitly skips `.claude` and `.worktrees` (`AGENT_DIRS`), has zero historical transcript importers, has zero live FSEvents watchers, and has no mechanism to synthesize multi-session discoveries into an app's canonical **Goal, Vision, Decisions (`D-###`), Specification (`R-##`), Design Boards (`S##`/`F###`), and Tickets (`T-##`)**.

**Outcome:** Every historical and live session touching an app is deterministically attributed to that app, scrubbed of secrets/personal paths, indexed into content-addressed evidence spans (`EV-...`), and distilled into **propose-only `T1` Vision & Spec Delta proposals**. As the owner accepts (`T2`), rejects, or parks (`Fork as What-If`) deltas—and resolves cross-session contradictions (`CNF-...`)—the app's North-Star Vision, PRD, Spec, Canvas, and Tickets become monotonically more complete and certain.

---

## 2. Knowledge Axes (Kept Separate per `spekin-spec`)

### 2A. Proposed Glossary Hunks *(proposed only; `docs/GLOSSARY.md` not modified without owner approval)*
- **Project Anchors (`ProjectAnchors`)**: The deterministic identity set of an app across disk: canonical git common dir, main checkout path, all `git worktree list --porcelain` worktree paths, git remote URL slug, and explicit app aliases.
- **Evidence Span (`EV-<12hex>`)**: An immutable, content-addressed pointer to a specific turn, Markdown section, git commit, or `yravgCapture` block in a historical or live session, carrying a scrubbed verbatim quote and byte/turn coordinates.
- **Vision Delta Proposal (`T1`)**: A reviewable, non-mutating diff proposed from one or more `EV-...` spans targeting an app's North-Star Vision, Decision (`D-###`), Requirement (`R-##`), Canvas Board (`S##`/`F###`), or Ticket (`T-##`). Becomes canonical truth only on human `Accept` (`T2`).
- **Session Contradiction (`CNF-##`)**: A deterministic conflict flagged when an incoming session span or worktree artifact contradicts an accepted `D-###` decision, `R-##` rule, or locked `S##`/`F###` ID.
- **Vision Certainty (`C_vision`, `0..=100`)**: Deterministic integer score measuring how completely an app's Decisions, Requirements, UI Canvas Boards, and Conflict Hygiene are grounded in accepted revisions and verified session evidence.

### 2B. Domain Model (`crates/spekin-core/src/vision_sync.rs` + `crates/spekin-server/src/ingest/`)

#### Core Types (Rust source of truth -> `ts-rs` -> `packages/contracts`)
- `SessionSourceKind`: `"claude_code" | "orca" | "antigravity" | "gemini" | "aside_review" | "spekin_mode"`
- `ProjectAnchors`: `{ project_id: String, canonical_root: String, git_common_dir: Option<String>, worktrees: Vec<WorktreeAnchor>, aliases: Vec<String> }`
- `WorktreeAnchor`: `{ name: String, path_display: String, branch: String, head_sha: String, ahead: u32, behind: u32, dirty_files: u32, canvas_screens: Vec<String>, max_feature_id: Option<String> }`
- `EvidenceSpan`: `{ id: String /* EV-12hex */, source: SessionSourceKind, session_id: String, session_title: String, recorded_at: u64, branch: Option<String>, turn_or_line: String, verbatim_quote: String, content_sha256: String }`
- `DeltaTargetKind`: `"vision_goal" | "decision" | "requirement" | "canvas_board" | "ticket"`
- `ProposalDisposition`: `"pending_t1" | "accepted_t2" | "forked_what_if" | "rejected" | "superseded"`
- `VisionDeltaProposal`: `{ id: String /* VDP-## */, target_kind: DeltaTargetKind, target_id: String, base_revision: u32, summary: String, before_text: String, after_text: String, evidence_ids: Vec<String>, disposition: ProposalDisposition, undo_token: Option<String> }`
- `ContradictionRecord`: `{ id: String /* CNF-## */, target_id: String, accepted_claim: String, conflicting_claim: String, conflicting_evidence_id: String, status: "open" | "resolved_keep_accepted" | "resolved_adopt_new" }`
- `VisionCertaintyBreakdown`: `{ total: u8 /* 0..=100 */, decision_pts: u8 /* 0..=30 */, requirement_pts: u8 /* 0..=30 */, canvas_pts: u8 /* 0..=25 */, hygiene_pts: u8 /* 0..=15 */, confirmed_decisions: u32, total_decisions: u32, grounded_requirements: u32, total_requirements: u32, synced_boards: u32, total_boards: u32, open_contradictions: u32, pending_proposals: u32 }`

#### Domain Invariants
1. **Read-Only External Stores**: Connectors open external session files (`~/.claude`, `~/.gemini`, `~/orca/workspaces`, `~/handoffs`, `~/Documents/AsideReviews`) strictly read-only (`O_RDONLY`). Spekin never edits, truncates, or locks another agent's transcript or dirty worktree.
2. **Zero Cross-App Contamination**: A session or file attaches to project $P$ iff its normalized working directory, git common dir, explicit MCP `project_id`, or strict word-boundary slug header matches `ProjectAnchors(P)`. Ambiguous sessions go to an `Unassigned Inbox` (`0` silent auto-merges).
3. **Content-Addressed Idempotency**:
   $$\text{evidence\_id} = \text{"EV-"} \mathbin{\Vert} \text{hex}\!\left(\text{SHA256}(\text{source} \mathbin{\Vert} 0\text{x}00 \mathbin{\Vert} \text{session\_id} \mathbin{\Vert} 0\text{x}00 \mathbin{\Vert} \text{locator} \mathbin{\Vert} 0\text{x}00 \mathbin{\Vert} \text{quote\_sha256})\right)_{0..12}$$
   Re-running historical backfill across 10,000 turns produces `0` duplicate `EvidenceSpan` records and `0` duplicate `VisionDeltaProposal` cards.
4. **Propose-Only `T1` -> `T2` Law**: Live FSEvents, historical backfills, local `Qwen4` distillers, and `/api/mcp` pushes **can only create `pending_t1` proposals or `open` contradictions**. Accepted `PRD`, `Spec`, `Decision`, and `Ticket` revisions advance exclusively on authenticated human `POST .../vision/proposals/{id}/accept` (`T2`), recording a hash-chained audit event and a 1-step `undo_token`.
5. **Cross-Worktree ID Collision Guard**: Whenever two worktrees under `ProjectAnchors.worktrees` declare overlapping `S##` or `F###` IDs above `main`'s lock ceiling, Spekin raises an immediate deterministic `ContradictionRecord` (`target_kind: "canvas_board"`) with the exact collision-free renumbering range before merge.

### 2C. Repo Standards & Permanent ID Lock Pre-Flight
- **Rust Core / TypeScript UI / Zero Python (`AGENTS.md` Rule 6, `rules.mjs` R1)**: All ingestion cursors, path redaction, `EV-...` hashing, `C_vision` integer math, ID collision detection, and `T1`/`T2` state transitions live in `crates/spekin-core` and `crates/spekin-server`. Zero Python scripts.
- **Public-Repo Privacy Isolation (`AGENTS.md` Rule 8, `rules.mjs` R7)**:
  - All Stage 2 boards, sample datasets, and Stage 3 tests use synthetic public-safe **`Meranti Yard`** (`sample/meranti-vision-sync.mjs`) with paths normalized to `~/...` and zero personal names, emails, or client codes.
  - Runtime `scrub_evidence_text()` normalizes `/Users/<user>/` and `/home/<user>/` to `~/` and redacts API keys/tokens matching `sk-*`, `ghp_*`, `AKIA*`, PEM blocks, and `Authorization: Bearer *` prior to persistence.
- **Permanent `S##` & `F###` Collision-Free Lock Plan**:
  - `origin/main` (`b6062fa`) holds `S02`–`S79` and `F101`–`F751` (PR #199 took `F746`–`F751`).
  - Sibling worktrees hold `S80` (`item-104-phone-home`), `S81`–`S84` (`enterprise-delivery`, `F752`–`F785` + colliding `F751`), and `S85`–`S89` (`design-workflow-ux`, `F786`–`F815`).
  - **Reserved Rebase Buffer**: `F816`–`F821` (6 IDs) are explicitly left unused so `S80` (`F746`–`F750` -> `F816`–`F820`) and `ENT-01` (`F751` -> `F821`) rebase cleanly onto `main` in Loop Item 2 with zero renumbering cascades.
  - **Locked for Cross-Session Living Vision Sync**: Screens **`S90`–`S93`** (4 permanent screens) and Features **`F822`–`F841`** (20 permanent vertical-slice features).

---

## 3. Hand-Computed Golden Verification Vectors

### 3A. Golden Vector `GV-SYNC-01` — Deterministic Vision Certainty (`C_vision`) & 6-Session Convergence

#### Exact Integer Formula (`spekin_core::vision_sync::compute_vision_certainty`)
Using integer half-up rounding $\text{round\_div}(a, b) = \lfloor (a + \lfloor b / 2 \rfloor) / b \rfloor$ (with $0$ when $b = 0$) and zero floating-point operations:
- $P_{\text{dec}} = \text{round\_div}(30 \times D_{\text{confirmed}}, D_{\text{total}}) \in [0, 30]$
- $P_{\text{req}} = \text{round\_div}(30 \times R_{\text{grounded}}, R_{\text{total}}) \in [0, 30]$
- $P_{\text{ui}} = \text{round\_div}(25 \times B_{\text{synced}}, B_{\text{total}}) \in [0, 25]$
- $P_{\text{hyg}} = \max(0,\; 15 - 5 \times N_{\text{contradictions}} - 2 \times N_{\text{pending}}) \in [0, 15]$
- $C_{\text{vision}} = \min(100,\; P_{\text{dec}} + P_{\text{req}} + P_{\text{ui}} + P_{\text{hyg}})$

#### Hand-Computed States (Reproduced Verbatim in `S90`–`S93` & Stage 3 Unit Tests)

| Metric / Pillar | State A: Pre-Sync Baseline (`PRD r1`, `Spec r4`) | Arithmetic (State A) | State B: Post-Sync (`PRD r2`, `Spec r5`, 6 Sessions) | Arithmetic (State B) |
| --- | --- | --- | --- | --- |
| **Confirmed Decisions ($P_{\text{dec}}$)** | `8 / 12` decisions confirmed | $\lfloor(240 + 6)/12\rfloor = \mathbf{20}/30$ | `12 / 12` decisions confirmed | $\lfloor(360 + 6)/12\rfloor = \mathbf{30}/30$ |
| **Grounded Requirements ($P_{\text{req}}$)** | `5 / 10` reqs linked to `EV` + `T-##` | $\lfloor(150 + 5)/10\rfloor = \mathbf{15}/30$ | `10 / 10` reqs linked to `EV` + `T-##` | $\lfloor(300 + 5)/10\rfloor = \mathbf{30}/30$ |
| **Synced UI Boards ($P_{\text{ui}}$)** | `2 / 4` boards matched, `0` orphans | $\lfloor(50 + 2)/4\rfloor = \mathbf{13}/25$ | `4 / 4` boards matched, `0` orphans | $\lfloor(100 + 2)/4\rfloor = \mathbf{25}/25$ |
| **Conflict Hygiene ($P_{\text{hyg}}$)** | `1` contradiction, `2` pending `T1` | $\max(0, 15 - 5 - 4) = \mathbf{6}/15$ | `0` contradictions, `1` parked What-If | $\max(0, 15 - 0 - 2) = \mathbf{13}/15$ |
| **Total Vision Certainty ($C_{\text{vision}}$)** | **`54%` (`Evolving`)** | $20 + 15 + 13 + 6 = \mathbf{54}$ | **`98%` (`High Certainty`, `+44 pts`)** | $30 + 30 + 25 + 13 = \mathbf{98}$ |

#### The 6 Canonical Sample Sessions (`Meranti Yard`) Driving `54% -> 98%`
1. **`SES-01` (`claude_code`, historical `.jsonl`, 42 turns, `feat/berth-tidal-gate`)**: Confirms `D-009` (*"Lock berth load-out tidal window check at 06:15 UTC with 0.4 deg max barge trim"*) and grounds `R-06` (`EV-7a31c904e21b`).
2. **`SES-02` (`orca`, sibling worktree `~/orca/workspaces/MerantiYard/cost-variance`, 19 turns)**: Syncs unmerged boards `S85` & `S87` (`canvas-states.json` hash `a4c91e2b`) and detects cross-worktree feature range `F786`–`F805` (`EV-9c42f18a03d4`).
3. **`SES-03` (`antigravity`, historical brain `walkthrough.md`, 14 turns)**: Grounds `D-010` / `R-07` (offline barge trim check) and triggers contradiction **`CNF-01`** (*"Allow 30-minute crane reservation hold"* vs accepted `D-004` *"15-minute hold expiry"*, `EV-2f88d61c77a0`).
4. **`SES-04` (`gemini`, live `/api/mcp` push + `~/handoffs/meranti-vision-2026-12-19.md`, 11 turns)**: Sharpens North-Star Vision Goal (`PRD §1 r2`: adds deterministic steel-package variance gate `+5.0%` before berth release) and grounds `D-011` / `R-08` (`EV-5e19b044c8f2`).
5. **`SES-05` (`aside_review`, `~/Documents/AsideReviews/meranti-2026-12-19/report.md`, 6 DOM captures)**: Converts verified mobile & contrast findings into `R-09` (`390px` Quick Compare sheet) and `R-10` (`5.33:1` WCAG AA metadata ink) (`EV-b340e71991ca`).
6. **`SES-06` (`spekin_mode`, live FSEvents stream on `docs/design/meranti-canvas/canvas-states.json`)**: Syncs `4 / 4` boards (`0` orphan `F###`), confirms `D-012`, and leaves 1 optional `What-If` proposal (`VDP-06`, multi-yard federation) parked (`EV-d812a5530ef9`).

### 3B. Golden Vector `GV-SYNC-02` — Idempotent Re-Ingest, Secret Scrubbing & RLVR Certificate Grader
- **Input raw turn**: `"cwd": "<HOME_DIR>/orca/workspaces/MerantiYard/cost-variance"`, text `"Use ANTHROPIC_API_KEY=sk-ant-***sample*** and lock R-08 threshold at +5.0%."`
- **Scrubbed stored quote**: `cwd_display = "~/orca/workspaces/MerantiYard/cost-variance"`, `verbatim_quote = "Use ANTHROPIC_API_KEY=[REDACTED_SECRET] and lock R-08 threshold at +5.0%."`
- **Idempotency check**: Ingesting twice yields `spans.len() == 1`, `proposals.len() == 1`.
- **Deterministic RLVR Reward Grader (`grade_session_extraction`, `R_total in [0.0, 1.0]`)**:
  - Hard gate `G_cert = 0.0` if any emitted proposal lacks a valid `EV-...` ID, fabricates a non-substring quote, mutates accepted state directly, or leaks an unredacted secret/home path.
  - When `G_cert == 1`: $R = 0.40 \cdot F_{1,\text{decisions}} + 0.35 \cdot F_{1,\text{requirements\_and\_fids}} + 0.25 \cdot \text{Acc}_{\text{contradictions}}$.

---

## 4. API & Storage Contract (`spekin-store-fs` + `spekin-server`)

Persisted per project under `<SPEKIN_DATA>/projects/<id>/vision_sync.json` (and `<SPEKIN_DATA>/links/<id>/vision_sync.json` for linked repos) with `0600` atomic writes and hash-chained audit events:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/projects/{id}/vision` | Returns `{ vision_markdown, revision, certainty: VisionCertaintyBreakdown, history, proposals, contradictions, anchors }` |
| `POST /api/projects/{id}/sessions/scan` | Runs idempotent historical + worktree backfill across configured connectors; returns `{ scanned_sessions, new_spans, new_proposals, new_contradictions }` |
| `GET /api/projects/{id}/sessions` | Lists attributed historical + live sessions with source filters, turn counts, branch/worktree badges, and extracted `EV-...` spans |
| `POST /api/projects/{id}/vision/proposals/{vdp_id}/accept` | Human `T2` accept: applies diff to `PRD`/`Spec`/`Decision`/`Breakdown`, bumps revision, appends audit log, issues 1-step `undo_token` |
| `POST /api/projects/{id}/vision/proposals/{vdp_id}/fork` | Parks proposal as a non-mutating `What-If` exploration card |
| `POST /api/projects/{id}/vision/proposals/{vdp_id}/undo` | Reverts the most recent `T2` accept using its `undo_token` |
| `POST /api/projects/{id}/vision/contradictions/{cnf_id}/resolve` | Resolves `CNF-##` (`keep_accepted` vs `adopt_new` with rationale) and recalculates `C_vision` |
| `POST /api/mcp` (`spekin.sync_session_turn`, `spekin.propose_vision_delta`) | Live MCP push for Gemini, Claude Code, Orca, Antigravity, and `/spekin-mode` playbooks |

---

## 5. Vertical-Slice Tickets (`S90`–`S93`, `F822`–`F841`)

### Screen `S90` — Living Vision, Certainty Breakdown & `T1 -> T2` Reconciliation (`01 Planning` / `02 Spec`)
- **`F822` (`PARTIAL`, `P0`) — Living Vision Header & Deterministic Certainty Meter (`C_vision`)**
  - **Entry:** `Projects > Meranti Yard > 01 Planning > click Living Vision tab`.
  - **Data:** `sample/meranti-vision-sync.mjs -> CERTAINTY_AFTER (98%), VISION_GOAL_R2`.
  - **Blocked by:** None.
  - **TDD / Golden Vector:** Rust unit test reproduces `GV-SYNC-01` State A (`54`) and State B (`98`) identically.
- **`F823` (`NEW`, `P0`) — Propose-Only `T1 -> T2` Vision, PRD & Spec Delta Queue with `Fork What-If` & `Undo`**
  - **Entry:** `01 Planning > Living Vision > click Pending T1 Proposals (3)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> PROPOSALS (VDP-01..VDP-06)`.
  - **Blocked by:** `F822`.
  - **TDD / Golden Vector:** Server integration test verifies `pending_t1 -> accepted_t2` bumps `PRD`/`Spec` revision, writes audit chain, and `undo` restores prior revision.
- **`F824` (`NEW`, `P0`) — Cross-Session Contradiction Detector & Side-by-Side Resolver (`CNF-01`)**
  - **Entry:** `01 Planning > Living Vision > click Open Contradictions (1 · CNF-01)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> CONTRADICTIONS[0] (D-004 15m vs SES-03 30m)`.
  - **Blocked by:** `F822`.
  - **TDD / Golden Vector:** Resolving `CNF-01` increases `P_hyg` by `+5` points (`GV-SYNC-01`).
- **`F825` (`PARTIAL`, `P1`) — End-to-End Provenance Drawer (`Goal / D-### / R-## -> EV-...` Quote)**
  - **Entry:** `01 Planning > Living Vision > click Provenance chip (6 sessions · 14 spans) on R-08`.
  - **Data:** `sample/meranti-vision-sync.mjs -> EVIDENCE_SPANS`.
  - **Blocked by:** `F823`.
  - **TDD / Golden Vector:** Every accepted requirement displays clickable `EV-...` chips opening the scrubbed transcript turn.
- **`F826` (`NEW`, `P1`) — Monotonic Vision Evolution Timeline (`r1 54% -> r2 76% -> r3 98%`)**
  - **Entry:** `01 Planning > Living Vision > click Evolution Timeline`.
  - **Data:** `sample/meranti-vision-sync.mjs -> VISION_TIMELINE`.
  - **Blocked by:** `F822`.
  - **TDD / Golden Vector:** Renders revision nodes with pillar deltas and contributing session badges.

### Screen `S91` — Multi-Agent Session Connectors, Historical Backfill & Scrubbed Transcript Reader
- **`F827` (`PARTIAL`, `P0`) — 6-Source Session Connector Matrix & Live Heartbeat (`Claude, Orca, Antigravity, Gemini, Aside, /spekin-mode`)**
  - **Entry:** `Projects > Meranti Yard > click Sessions & Sync in stage header (or /l/meranti-yard > Sessions tab)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> CONNECTORS (6 sources)`.
  - **Blocked by:** None.
- **`F828` (`NEW`, `P0`) — Idempotent Historical Backfill Scanner (`Scan past sessions`)**
  - **Entry:** `Sessions & Sync > click Scan Historical Sessions`.
  - **Data:** `sample/meranti-vision-sync.mjs -> BACKFILL_PREVIEW (6 sessions, 92 turns, 0 duplicates)`.
  - **Blocked by:** `F827`.
- **`F829` (`NEW`, `P1`) — Unified Multi-Agent Transcript Reader with Highlighted Extraction Spans**
  - **Entry:** `Sessions & Sync > click session row SES-04 (Gemini · Steel variance gate)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> SESSIONS[3] & TRANSCRIPT_TURNS`.
  - **Blocked by:** `F828`.
- **`F830` (`PARTIAL`, `P0`) — Multi-Worktree Auto-Discovery (`git worktree list --porcelain`)**
  - **Entry:** `Sessions & Sync > click Worktrees & Branches (4 active)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> WORKTREES`.
  - **Blocked by:** `F827`.
- **`F831` (`NEW`, `P0`) — Deterministic Privacy & Secret Redaction Gate (`GV-SYNC-02`)**
  - **Entry:** `Sessions & Sync > click Privacy & Redaction Audit`.
  - **Data:** `sample/meranti-vision-sync.mjs -> REDACTION_AUDIT`.
  - **Blocked by:** None.

### Screen `S92` — `/spekin-mode` Live Canvas Watcher, Worktree Collision Guard & Ticket Sync
- **`F832` (`PARTIAL`, `P0`) — Live FSEvents `/spekin-mode` Stage 1–3 Artifact Watcher (`< 500 ms`)**
  - **Entry:** `03 Design > click Live Sync & Worktrees pill in studio bar`.
  - **Data:** `sample/meranti-vision-sync.mjs -> LIVE_WATCH_EVENTS`.
  - **Blocked by:** `F830`.
- **`F833` (`NEW`, `P1`) — Sibling-Worktree Canvas Preview & Permanent `S##` / `F###` Collision Guard**
  - **Entry:** `03 Design > Live Sync > click Worktree ID Guard (1 collision flagged)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> ID_COLLISION_REPORT`.
  - **Blocked by:** `F830`.
- **`F834` (`NEW`, `P1`) — Coverage Matrix & Spec-to-Ticket (`rN -> rN+1`) Diff Reconciler**
  - **Entry:** `03 Design > Live Sync > click Reconcile Tickets & Contracts`.
  - **Data:** `sample/meranti-vision-sync.mjs -> TICKET_RECONCILE_DIFF`.
  - **Blocked by:** `F823`, `F832`.
- **`F835` (`NEW`, `P1`) — Aside Review & `yravgCapture` Finding-to-Ticket Bridge**
  - **Entry:** `03 Design > Live Sync > click Aside Reviews (SES-05 · 6 captures)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> ASIDE_FINDINGS`.
  - **Blocked by:** `F827`.
- **`F836` (`PARTIAL`, `P2`) — `/spekin-mode` Real-Time MCP Push Hook & Offline Spool**
  - **Entry:** `03 Design > Live Sync > click MCP Hook Status`.
  - **Data:** `sample/meranti-vision-sync.mjs -> MCP_HOOK_STATUS`.
  - **Blocked by:** `F827`.

### Screen `S93` — Mobile Vision Triage (`390x844`), `1024px` Split Ledger, `Cmd+K` & RLVR Verifier Gate
- **`F837` (`PARTIAL`, `P1`) — `390x844` Mobile Vision Pulse & `44x44 px` Thumb-Zone `T1 -> T2` Triage Sheet**
  - **Entry:** `Open /p/meranti-yard/planning on 390x844 phone > tap Living Vision (98% · 2 T1)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> MOBILE_TRIAGE_CARDS`.
  - **Blocked by:** `F823`.
- **`F838` (`PARTIAL`, `P1`) — `1024px` Container-Query Compact Vision & Session Rail (`Cmd+\`)**
  - **Entry:** `Resize window to 1024x768 on Living Vision > toggle Session Rail (Cmd+\)`.
  - **Data:** `sample/meranti-vision-sync.mjs -> CERTAINTY_AFTER at 1024x768`.
  - **Blocked by:** `F822`.
- **`F839` (`NEW`, `P2`) — `Cmd/Ctrl+K` Global Cross-Agent Session & Decision Search**
  - **Entry:** `Press Cmd/Ctrl+K > type "tidal window" or "SES-01"`.
  - **Data:** `sample/meranti-vision-sync.mjs -> PALETTE_SESSION_HITS`.
  - **Blocked by:** `F828`.
- **`F840` (`NEW`, `P1`) — Option-Gated Local `Qwen4` / Heuristic Distiller & Deterministic RLVR Verifier (`Dr. GRPO` / `DAPO`)**
  - **Entry:** `Living Vision > click Extractor & RLVR Certificate Gate`.
  - **Data:** `sample/meranti-vision-sync.mjs -> RLVR_CERTIFICATE_STATS`.
  - **Blocked by:** `F828`, `F831`.
- **`F841` (`PARTIAL`, `P0`) — Zero-Slop WCAG AA (`>= 5.33:1`) Contrast & Public-Fixture Isolation Ratchet**
  - **Entry:** `Run slop-scan.mjs, contrast.mjs, and check:rules across all Vision Sync boards & modules`.
  - **Data:** `Measured contrast ratios (>= 5.33:1 AA, 7.99:1 AAA PARTIAL) & 0-error slop-scan`.
  - **Blocked by:** None.
