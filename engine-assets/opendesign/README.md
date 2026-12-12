# OpenDesign prompt assets (ADR 0010)

The Rust engine (`crates/spekin-server/src/runs`) composes a run's prompt from these files. They are
copied unchanged from OpenDesign (Apache-2.0, https://github.com/nexu-io/open-design) at commit
`556ccc524a803e5d914883d888ee7e15c46b42ce`; see `LICENSE` here and the root `NOTICE`.

- `plugins/_official/scenarios/od-next-strategy/`: the planning and build strategy (core prompt,
  orchestration, task profiles, device frames).
- `craft/`: the craft notes the legacy deck composer reads.
- `skills/`, `design-systems/`: empty; a run grants the agent read access to them.

`npm run app` points the server at this folder (`SPEKIN_OD_ROOT`). No OpenDesign code runs.
To refresh from a newer OpenDesign: copy the same two folders from its checkout and update the commit above.
