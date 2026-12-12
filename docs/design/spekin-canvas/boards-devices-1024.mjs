// T02 Desktop at 1024 (IMP-71, D-RESP-1). Owner: lead. Draws three existing desktop screens again inside a
// 1024 x 768 frame (.sp-dframe), so the 1024 band rules (css/zz-band-1024.css) show on the canvas exactly as the
// app renders them at a 1024 viewport. The screens are the same html as their own boards (K.RAW), never a copy.
import { boards as styleBoards } from './boards-style.mjs';
import { boards as reviewBoards } from './boards-review.mjs';
import { boards as deliveryBoards } from './boards-delivery.mjs';

export const tier = 'Models, usage and devices';
export const order = 6;

export function boards(K) {
  const { note } = K;
  // The other modules fill K.RAW when they run; build order is alphabetical, so run them here when needed.
  if (!K.RAW.S30_review) styleBoards(K);
  if (!K.RAW.S32_applied) reviewBoards(K);
  if (!K.RAW.S34_copied) deliveryBoards(K);
  const n = (html, y) => note(html, `left:1072px;top:${y}px;max-width:344px`);
  const s30 = K.frame1024(K.RAW.S30_review, 'S30')
    + n('<b>S30 Visual review at 1024 by 768</b>. The two token columns stack into one, so no column sits on top of another.', 40)
    + n('<b>Module stack scrolls</b>: each module keeps its own height instead of squeezing; the five sample controls wrap to the width.', 150)
    + n('Every control that works at 1440 can still be reached here (the 1024 reach check).', 260);
  const s32 = K.frame1024(K.RAW.S32_applied, 'S32')
    + n('<b>S32 Applied in place at 1024 by 768</b>. The frame is fitted to the canvas, so the canvas never scrolls sideways.', 40)
    + n('<b>Edit bar</b> spans the canvas above the tool dock and wraps; the inspector is 264 px wide.', 150)
    + n('<b>Zoom</b> moves to the top right, so it never sits on the tool dock or the edit bar.', 240);
  const s34 = K.frame1024(K.RAW.S34_copied, 'S34')
    + n('<b>S34 Copied for an agent at 1024 by 768</b>. The file list takes 300 px, so the right column keeps its framework switch.', 40)
    + n('<b>Copied toast</b> sits over the empty foot of the right column, not across both columns. It has Close.', 150);
  return [
    {
      file: 'T02-desktop-1024', code: 'T02', reuses: [['S30', 'S30-style-review'], ['S32', 'S32-targeted-change'], ['S34', 'S34-coding-handoff'], ['S35', 'S35-project-shell']], tier: 'DEVICES', name: 'Desktop at 1024: the same screens in a smaller window',
      ext: 'New (D-RESP-1, 28 Nov 2026). The desktop boards are drawn at 1440 px; T01 starts below 1024 px. Between them the same desktop layout gives way: nothing scrolls sideways and no control is covered. This board draws the three screens that needed their own 1024 layout.',
      lives: 'Spekin web app · the same routes as desktop. The layout changes by the width of the app root (a container query named spk), not by the user agent.',
      views: [
        { id: 's30', screen: 'S30', screenName: 'Style review', label: 'S30 Style review', html: s30, entry: 'Projects &gt; Meranti Yard &gt; DESIGN.md (Visual review) with the window at 1024 by 768.', data: 'The S30 Visual review html (sample/parts/style.mjs → STYLE_TOKENS, STYLE_CTX).' },
        { id: 's32', screen: 'S32', screenName: 'Targeted change', label: 'S32 Applied in place', html: s32, entry: 'S32 Applied in place with the window at 1024 by 768.', data: 'The S32 Applied in place html (sample/parts/review.mjs).' },
        { id: 's34', screen: 'S34', screenName: 'Coding hand-off', label: 'S34 Copied', html: s34, entry: 'Hand off &gt; Copy for a coding agent with the window at 1024 by 768.', data: 'The S34 Copied html (sample/parts/delivery.mjs → DELIVERY_PROMPT, DELIVERY_FRAMEWORKS).' },
      ],
      side: {
        must: [
          'From 1024 to 1439 px the desktop layout stays; nothing scrolls sideways and every control that works at 1440 can be clicked.',
          'S30: the token columns stack and the module stack scrolls; the sample controls wrap.',
          'S32: the frame fits the canvas; the edit bar spans above the tool dock; zoom moves to the top right; the inspector is 264 px.',
          'S34: the file list is 300 px; the copied toast sits over the right column.',
        ],
        motion: [
          ['Resize', 'Nothing animates on resize: the band rules switch at once when the app root crosses 1024 or 1440 px.'],
        ],
        stories: [
          ['F543', 'new', 'Desktop band 1024 to 1439 px: the same screens give way without sideways scroll or covered controls; S30, S32 and S34 have their own layout (D-RESP-1).', 'PRD'],
        ],
        where: '<span><b>CSS:</b> <code>docs/design/spekin-canvas/css/zz-band-1024.css</code> (board classes, synced into <code>@spekin/design</code>) and <code>apps/web/src/app.css</code> (app-only classes). Both are <code>@container spk</code>: <code>#root</code> in the app, <code>.sp-dframe</code> on a board.</span><span><b>Checks:</b> <code>npm run e2e:sweep</code> and <code>npm run e2e:reach</code> at 1024 by 768; <code>npm run harness -- T02</code> compares these frames with the app at 1024.</span>',
      },
    },
  ];
}
