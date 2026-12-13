// Workspace group (S58), added after the canvas (yravg canvas board standard, owner choice 12 Dec 2026): every
// screen shows its permanent Screen number and a Favourite star in the project bar, is found with Cmd/Ctrl+K, and a
// screen opened from the palette with Shift+Enter shows as a Floating window over the current one.
// The screen under the new parts is S05 Decision log exactly as drawn there (reused, its own NEW marks removed).
// Numbers and names come from apps/web/src/workspace/screens.ts (the registry); S58 is the next free number.
import { readFileSync } from 'node:fs';
import { boards as gapA } from './boards-gap-a.mjs';

// The registry as the app reads it (sample mode: screens that open here, live-only ones left out), so the drawn
// palette lists what Cmd/Ctrl+K really lists.
const REG = [...readFileSync(new URL('../../../apps/web/src/workspace/screens.ts', import.meta.url), 'utf8')
  .matchAll(/\{ n: '([ST]\d\d)', name: (['"])(.*?)\2, kw: .*?, open: (null|M \+ '[^']*'|'[^']*')(, live: true)?/g)]
  .filter((m) => m[4] !== 'null' && !m[5]).map((m) => ({ n: m[1], name: m[3] }));

export const tier = 'Workspace';
export const order = 8;

export function boards(K) {
  const { S, ic, ib, btn, note, NT } = K;
  // ---------- the S05 screen as drawn on S05 (state "log"), without its board notes and NEW marks ----------
  const s05 = gapA(K).find((x) => x.code === 'S05');
  const plain = (html) =>
    html
      .replace(/<div class="note[^"]*" style="[^"]*">[\s\S]*?<\/div>/g, '')
      .replaceAll(NT, '')
      .replace(/ class="isnew ([^"]*)"/g, ' class="$1"')
      .replace(/ class="([^"]*) isnew"/g, ' class="$1"')
      .replace(/ class="isnew"/g, '');
  const base = plain(s05.views.find((v) => v.id === 'log').html);

  // ---------- Screen chip and Favourite star (project bar, after the project name) ----------
  const star = (on, n, name) =>
    `<button type="button" class="sp-star${on ? ' on' : ''} isnew" aria-pressed="${on}" aria-label="${on ? 'Remove' : 'Add'} ${n} ${name} ${on ? 'from' : 'to'} favourites" data-does="${on ? 'Unstars this screen: it leaves Favourites in Cmd/Ctrl+K' : 'Stars this screen: it shows first under Favourites in Cmd/Ctrl+K'}" data-feature="F620">${NT}${ic('star', 14)}</button>`;
  const chip = (on) =>
    `<span class="sp-scrg isnew" data-feature="F619">${NT}<button type="button" class="sp-scr" data-feature="F624" data-screen-chip="S05" title="S05 Decision log. Click to copy the link (r=S05)" aria-label="Screen S05 Decision log: copy its link" data-does="Copies this screen's link with r=S05; opening it, or a reload, shows this screen"><b>S05</b></button>${star(on, 'S05', 'Decision log').replace(' isnew', '').replace(NT, '')}</span>`;
  // The chip follows the project button, before the Item 91 source parts (badge, branch chip), as in the app.
  const withChip = (html, on) => html.replace('<span class="sp-chip spk-src"', chip(on) + '<span class="sp-chip spk-src"');

  // ---------- Command palette, as built (#183): exact number, Recent, Favourites, Windows, Commands, Projects, Settings ----------
  const row = (n, t, sel = false, fav = false, sub = '') =>
    `<div class="spk-pal-row"><button type="button" role="option" aria-selected="${sel}" class="int-pr spk-pal-pr${sel ? ' sel' : ''}" data-does="Opens ${n ? n + ' ' : ''}${t}; Enter opens its page, Shift+Enter opens it in a Floating window" data-feature="F621"><span class="spk-pal-n">${n}</span><span class="t">${t}${sub ? `<small>${sub}</small>` : ''}</span></button>${
      n
        ? `<button type="button" class="spk-pal-star${fav ? ' on' : ''}" aria-pressed="${fav}" aria-label="${fav ? 'Remove' : 'Add'} ${n} ${fav ? 'from' : 'to'} favourites" data-does="Stars the screen: starred screens show first under Favourites" data-feature="F620">${ic('star', 14)}</button>`
        : ''
    }</div>`;
  const grp = (label, rows) => `<div role="group" aria-label="${label}"><div class="int-pg">${label}</div>${rows.join('')}</div>`;
  const palette = `<div class="spk-pal-scrim isnew" data-feature="F621">${NT}<div class="spk-pal" role="dialog" aria-modal="true" aria-label="Command palette">
<div class="int-pq">${ic('search', 18)}<input class="spk-pal-in" aria-label="Find a screen by number, name or keyword, a command or a project" value="S36"><span class="sp-fill"></span><span class="int-k">esc</span></div>
<div class="spk-pal-list" role="listbox" aria-label="Results">
${grp('Screen number', [row('S36', 'Models and usage: source, local CLI, API key, estimate, ledger and caps', true)])}
</div>
<div class="spk-pal-foot"><span><span class="int-k">↑↓</span> move</span><span><span class="int-k">↵</span> open</span><span><span class="int-k">⇧↵</span> open in a window</span><span><span class="int-k">esc</span> close</span></div>
</div></div>`;
  const recentPalette = palette
    .replace('<input class="spk-pal-in" aria-label="Find a screen by number, name or keyword, a command or a project" value="S36">', '<input class="spk-pal-in" aria-label="Find a screen by number, name or keyword, a command or a project" placeholder="Type a screen number (S05), a name or a keyword">')
    .replace(
      /<div class="spk-pal-list"[\s\S]*?\n<\/div>\n<div class="spk-pal-foot">/,
      `<div class="spk-pal-list" role="listbox" aria-label="Results">
${grp('Recent', [row('S15', REG.find((x) => x.n === 'S15').name, true), row('S06', REG.find((x) => x.n === 'S06').name)])}
${grp('Favourites', [row('S05', 'Decision log', false, true)])}
${grp('Windows', REG.filter((x) => !['S15', 'S06', 'S05'].includes(x.n)).map((x) => row(x.n, x.name)))}
${grp('Commands', [row('', 'Go to Projects home'), row('', 'Show all projects'), row('', 'New project')])}
${grp('Projects', [row('', 'Meranti Yard', false, false, 'Demo project')])}
${grp('Settings', [row('', 'Models and usage')])}
</div>
<div class="spk-pal-foot">`,
    );

  // ---------- Floating window: S36 opened with Shift+Enter, over the current screen ----------
  const U = S.USAGE;
  const winCtl = (min = false) =>
    `<div class="spk-win-ctl isnew" data-feature="F623">${NT}${ib('minus', 'Minimise S36 Models and usage', { sm: true, does: 'Minimises the window to the dock at the bottom; the screen keeps its state', f: 'F623' })}${ib('max', 'Maximise S36 Models and usage', { sm: true, does: 'Fills the work area; press again to restore the size and place', f: 'F623' })}${ib('panelR', 'Dock S36 Models and usage on the right', { sm: true, does: 'Docks the window as a panel on the right of the work area; undock floats it again', f: 'F623' })}${ib('x', 'Close S36 Models and usage', { sm: true, does: 'Closes the window; the screen under it is unchanged', f: 'F623' })}</div>`;
  const usageBody = `<div class="spk-win-body">
<div class="spk-win-row"><span>Source</span><b>${U.source}</b></div>
<div class="spk-win-row"><span>Used this month</span><b>${U.used.toLocaleString('en-US')} of ${U.cap.toLocaleString('en-US')} cr</b></div>
<div class="spk-win-meter" aria-hidden="true"><u style="width:${Math.round((U.used / U.cap) * 100)}%"></u></div>
<div class="spk-win-row"><span>Model for chat</span><b>Sonnet 5.5</b></div>
<div class="spk-win-row"><span>Cap per job</span><b>40 cr</b></div>
${btn('Open the full page', { does: 'Opens S36 as a page in this tab (r=S36); the window closes', f: 'F622', sm: true })}
</div>`;
  const win = `<section class="spk-win isnew" role="dialog" aria-label="S36 Models and usage" data-feature="F622" style="left:836px;top:150px;width:520px">${NT}
<header class="spk-win-h" data-does="Drag to move the window; drag an edge or corner to resize it" data-feature="F622"><span class="sp-scr" data-screen-chip="S36"><b>S36</b>Models and usage</span>${star(false, 'S36', 'Models and usage').replace(' isnew', '').replace(NT, '')}<span class="sp-fill"></span>${winCtl()}</header>
${usageBody}
<span class="spk-win-grip" aria-hidden="true"></span>
</section>`;
  const dock = `<div class="spk-dock isnew" role="toolbar" aria-label="Minimised windows" data-feature="F625">${NT}<button type="button" class="spk-dock-w" data-does="Restores the window to its last size and place" data-feature="F625"><b>S36</b>Models and usage</button></div>`;

  const into = (html, extra) => html.replace(/<\/div>$/, extra + '</div>');
  const vChip = withChip(base, false)
    + note('<b>Screen number.</b> Every screen shows its permanent number from the registry; clicking it copies the link. The tab title is “S05 Decision log · Spekin” and the link carries <code>r=S05</code>, so a reload or a shared link opens this screen.', 'left:300px;top:70px;width:300px');
  const vStar = withChip(base, true)
    + note('<b>Starred.</b> The star fills; S05 now shows first under Favourites in Cmd/Ctrl+K. Stars are kept on this computer.', 'left:300px;top:70px;width:280px');
  const vPalette = into(withChip(base, true), recentPalette)
    + note('<b>Cmd+K on macOS, Ctrl+K elsewhere, from any screen.</b> Groups: exact number, Recent (last 8), Favourites, Windows, Commands, Projects, Settings. Esc closes and gives focus back.', 'left:1080px;top:120px;width:300px');
  const vNumber = into(withChip(base, true), palette)
    + note('<b>Typing a whole number</b> (S36 or s36) shows that screen alone. Enter opens its page; Shift+Enter opens it in a Floating window over this screen.', 'left:1080px;top:120px;width:300px');
  const vWindow = into(withChip(base, true), win)
    + note('<b>Floating window.</b> Drag the title to move, an edge to resize. The window title carries the number and the star. One window per screen; opening it again brings it to the front.', 'left:520px;top:600px;width:290px');
  const vMin = into(withChip(base, true), dock)
    + note('<b>Minimised.</b> The window waits in the dock with its number; the screen under it is unchanged. A reload reopens the front window from <code>r=</code>.', 'left:300px;top:720px;width:300px');

  return [{
    file: 'S58-screen-chip-windows', code: 'S58', tier: 'WORKSPACE', name: 'Screen chip, favourite star and floating window',
    ext: 'New, added after the canvas (owner, 12 Dec 2026; yravg canvas board standard). Builds on the Command palette already in the app (Cmd/Ctrl+K, PR #183).',
    lives: 'Every screen inside a project: the chip and star in the project bar (S35); the palette and floating windows over any screen.',
    reuses: [['S05', 'S05-decision-log'], ['S35', 'S35-project-shell']],
    views: [
      { id: 'chip', label: 'Screen chip', html: vChip, entry: 'Cmd/Ctrl+K › type S05 › Enter.', data: 'apps/web/src/workspace/screens.ts → SCREENS (S05); fixtures/meranti-yard.json → decision log.' },
      { id: 'star', label: 'Starred', html: vStar, entry: 'Screen chip › click the star.', data: 'Favourites kept on this computer (spk.palette.favourites).' },
      { id: 'palette', label: 'Command palette', html: vPalette, entry: 'Any screen › Cmd/Ctrl+K.', data: 'SCREENS; Recent and Favourites on this computer.' },
      { id: 'number', label: 'Typed number', html: vNumber, entry: 'Cmd/Ctrl+K › type S36.', data: 'SCREENS (S36).' },
      { id: 'window', label: 'Floating window', html: vWindow, entry: 'Cmd/Ctrl+K › type S36 › Shift+Enter.', data: 'sample usage (S.USAGE); SCREENS (S36).' },
      { id: 'min', label: 'Minimised', html: vMin, entry: 'Floating window › Minimise.', data: 'Open windows kept with the link (r=).' },
    ],
    side: {
      must: [
        'Every numbered screen shows its permanent number in the project bar (its name in the tooltip and the tab title); the number never changes (screens.lock.json).',
        'The star adds or removes the screen from Favourites; the palette shows Favourites before all screens.',
        'Cmd/Ctrl+K opens the palette from any screen, including while typing; Esc closes it and returns focus.',
        'Enter opens a screen as a page with r=<number>; Shift+Enter opens it in a Floating window over the current screen.',
        'A Floating window can move, resize, minimise, maximise, dock to the right and close; its title has the number and the star.',
        'One window per screen; opening it again brings it to the front. A reload reopens the front window from r=.',
        'Nothing on a drawn screen moves: the chip sits in the project bar beside the project name.',
      ],
      motion: [
        ['Palette', 'Fades and rises 8 px in 120 ms; rows move with the arrow keys without animation.'],
        ['Star', 'Fills in 120 ms; no bounce.'],
        ['Window', 'Opens from the palette row in 180 ms spring-ui; minimise shrinks it into the dock in 180 ms.'],
        ['Reduce Motion', 'All of it is instant.'],
      ],
      stories: [
        ['F619', 'built', 'Screen chip in the project bar: the permanent number; its tooltip names the screen.', 'yravg standard'],
        ['F620', 'built', 'Favourite star on the chip, on each palette row and in a window title.', 'yravg standard'],
        ['F621', 'built', 'Command palette (Cmd/Ctrl+K) from any screen: number, name or keyword; groups in a fixed order.', 'Milestonium'],
        ['F622', 'built', 'Floating window: a screen opened with Shift+Enter shows over the current one, moved and resized by hand.', 'Solvarium'],
        ['F623', 'built', 'Window controls: minimise, maximise, dock right, close.', 'Solvarium'],
        ['F624', 'built', 'Link and tab title: clicking the chip copies the link with r=<number>; the tab reads “S05 Decision log · Spekin”; a reload reopens the front window.', 'Solvarium'],
        ['F625', 'built', 'Dock of minimised windows with their numbers.', 'Solvarium'],
      ],
      where: '<span><b>Route:</b> any screen, with <code>?r=&lt;number&gt;</code>.</span><span><b>Registry:</b> <code>apps/web/src/workspace/screens.ts</code> and <code>screens.lock.json</code> (next free number S59).</span><span><b>Shared rules:</b> yravg-extensions <code>docs/standards/canvas-boards.md</code> (screens, palette, wins, link); Spekin keeps its own copy until EXT-006.</span>',
    },
  }];
}
