# Architecture decision records

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-decisions.md) | Record architecture decisions | accepted |
| [0002](0002-stack.md) | Rust core, TypeScript browser UI, no Python | accepted |
| [0003](0003-canvas-is-the-ui-source.md) | The design canvas is the source of truth for every screen | accepted |
| [0004](0004-reference-licences.md) | How we use reference products | accepted |
| [0005](0005-model-sources.md) | Three model sources: Hosted, Local CLI, API provider | accepted |
| [0006](0006-apache-2.md) | Apache-2.0 for the repository | accepted |
| [0007](0007-skills-library.md) | Free skills library: templates, user copies, GitHub sources that update | accepted |
| [0009](0009-opendesign-engine.md) | Engine: OpenDesign daemon now, Rust port behind a parity gate | superseded (see 0010) |
| [0010](0010-remove-opendesign-adoption.md) | Remove wholesale OpenDesign adoption; stand on Spekin's own engine | accepted |
| [0011](0011-linked-repository-writeback.md) | Linked projects: commit freely, push only the confirmed current branch to its own upstream, never forced | accepted |
| [0012](0012-multi-provider-and-worktree-proposals.md) | Multi-provider LLM runner and isolated git-worktree coding proposals | accepted |
| [0013](0013-hybrid-store-and-enterprise-governance.md) | Hybrid local FsStore and Postgres enterprise persistence, RBAC and baseline governance | accepted |

New ADR: copy the shape of 0002, take the next number, add a row here.
- [0008 Persistence: Postgres behind a storage trait](0008-persistence.md)
