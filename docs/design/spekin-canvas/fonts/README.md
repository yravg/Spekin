# Vendored fonts (OD-A12)

Inter and JetBrains Mono, SIL Open Font License 1.1 (OFL-Inter.txt, OFL-JetBrainsMono.txt, from
github.com/google/fonts, folders ofl/inter and ofl/jetbrainsmono). The font files are unmodified copies of what
fonts.googleapis.com/css2 served to Chrome on 30 Nov 2026 for weights 400, 500, 600 and 700, latin and latin-ext.
The @font-face rules are in ../css/fonts.css. `npm run canvas:build && npm run sync:design` copies this folder
(without this file) beside every built stylesheet.

| File | Bytes | SHA-256 | Source |
|---|---|---|---|
| inter-latin-ext.woff2 | 85272 | a28eb6d3ccb534ae0c94ca999371df024aab60b08c3c8a5720ee9e32fa0faaa2 | https://fonts.gstatic.com/s/inter/v20/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa25L7W0Q5n-wU.woff2 |
| inter-latin.woff2 | 48432 | c940764593d0fe5d596be327ca7558855e018039fb78509aa21921fd3644c3e4 | https://fonts.gstatic.com/s/inter/v20/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7W0Q5nw.woff2 |
| jetbrains-mono-latin-ext.woff2 | 11596 | 9c38cb2d0d2d93c1ee6e21fa78db76f13ea7e15e15cc64214c7ca89b6aaa35c4 | https://fonts.gstatic.com/s/jetbrainsmono/v24/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPx7cwgknk-6nFg.woff2 |
| jetbrains-mono-latin.woff2 | 31340 | 2c32b9b3ee358c119e210f6f5195f9bd34894d78a785ff2e95d60e718e400af4 | https://fonts.gstatic.com/s/jetbrainsmono/v24/tDbv2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yKwBNntkaToggR7BYRbKPxDcwgknk-4.woff2 |

Not included: the cyrillic, greek and vietnamese ranges. No board, sample or app text uses them; text a person
types in those scripts is drawn in the computer's own font.
