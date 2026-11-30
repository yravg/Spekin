# @spekin/design

Generated. Do not edit by hand.

- `spekin.css`: the canvas stylesheet (docs/design/spekin-canvas/spekin.css plus css/*.css), copied from the canvas build so the app uses the same tokens and classes as the boards (canvas-to-app rule 12: build the same as drawn).
- `fonts/`: Inter and JetBrains Mono (SIL OFL 1.1, texts beside them), copied from docs/design/spekin-canvas/fonts. spekin.css declares them, so the app asks no other computer for fonts (OD-A12).
- `icons.json`: the stroke icon paths the boards use (kit.mjs ICONS).

Refresh: `npm run canvas:build && npm run sync:design`. CI fails when this copy and the canvas differ (`npm run check:sync`).
