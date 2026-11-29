# Preview bridge scripts (data)

The `*.html` files here are OpenDesign's own preview scripts, Apache-2.0 (see `NOTICE`), copied
byte for byte from the pinned engine in `vendor/open-design`. Do not edit them by hand.

- Copy again after the engine moves: `node tools/parity/preview-bridges.mjs`, then
  `node tools/parity/preview-golden.mjs` and record the `previews` cases again.
- `node --test tools/parity/preview-bridges.test.mjs` (part of `npm run gate`) fails when a copy
  differs from the engine's source.
- `base-bridge.html` has one slot, `__OD_INITIAL_SCOPE__`, for the preview scope.
- `html.rs` and `../bridges.rs` are Spekin's Rust rewrite of the code that adds them.
