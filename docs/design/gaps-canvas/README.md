# Gaps canvas: published snapshot

"Spekin: gaps canvas for review before build" (24 Nov 2026), as the owner saw it on claude.ai.

- **Owner view (claude.ai sign-in, owner only):** https://claude.ai/artifact/PbMaGNdKCmfX2nDhPCBNoz
- **This folder:** `v1797073830/` is the published version, file for file (`canvas.json`, `Main`, `G00 gap map`,
  the 13 screen boards S02 to S25 and the canvas runtime `support.js`). It is design data only.
- **The real source** is the generator in `docs/design/spekin-canvas/` (`gaps-plan.mjs`, `build-gaps.mjs`,
  `boards-gap-*.mjs`). Its built boards are in `docs/design/spekin-canvas/gaps/project/`, and IMP-53 moved them
  into the main canvas `docs/design/spekin-canvas/project/`, which the state gate (`npm run harness`) compares
  against. Those builds are newer than this snapshot: they add the F103 home and Back buttons on the project bar.
  History and owner decisions: `docs/handoff/gaps-canvas.md`. Build parity in the app: `docs/handoff/gaps-canvas-parity.md`.

## View it locally

```sh
node docs/design/gaps-canvas/serve.mjs      # http://127.0.0.1:5182/  (PORT to change)
```

The snapshot links its stylesheet and pictures as claude.ai upload ids (`/_blob/<id>`). The server maps each id
through `docs/design/spekin-canvas/blobs-gaps.json` to the generator's files. The six reference pictures are private
and kept out of git; without them their frames show empty (copy them into
`docs/design/spekin-canvas/gaps/project/ref/` as `docs/handoff/gaps-canvas.md` says). Fonts load from Google Fonts.
