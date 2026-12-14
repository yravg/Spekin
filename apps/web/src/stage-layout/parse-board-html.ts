// Pure parser for .dc.html canvas boards and .html wireframes read from a linked or native project.
// Extracts board title, state buttons (data-state), and initial frame geometry for the infinite canvas.

export interface BoardStateInfo {
  id: string;
  label: string;
}

export interface ParsedBoardFrame {
  id: string;
  title: string;
  /** Optional data-state attribute to activate inside the rendered .dc.html iframe. */
  stateId?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ParsedBoard {
  title: string;
  filePath: string;
  isDcBoard: boolean;
  states: BoardStateInfo[];
  frames: ParsedBoardFrame[];
}

export function encodeRelPath(path: string): string {
  return path
    .split('/')
    .filter((s) => s.length > 0)
    .map(encodeURIComponent)
    .join('/');
}

function baseName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function parseBoardHtml(html: string, filePath: string): ParsedBoard {
  const fallbackTitle = baseName(filePath).replace(/\.dc\.html$/i, '').replace(/\.html?$/i, '');
  const isDcBoard = /\.dc\.html$/i.test(filePath) || /<x-dc\b/i.test(html) || /<sc-if\b/i.test(html);

  let title = fallbackTitle;
  const states: BoardStateInfo[] = [];

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const cleanTitle = (el: Element | null) => {
        const s = el?.textContent?.trim();
        return s && !s.includes('{{') ? s : null;
      };
      const t = cleanTitle(doc.querySelector('.ttl')) ?? cleanTitle(doc.querySelector('h1')) ?? cleanTitle(doc.querySelector('title'));
      if (t) title = t;
      const seen = new Set<string>();
      for (const btn of Array.from(doc.querySelectorAll('button[data-state]'))) {
        const id = btn.getAttribute('data-state')?.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const label = btn.textContent?.trim() || id;
        states.push({ id, label });
      }
    } catch {
      // Fall back to regex below.
    }
  } else {
    const h1Match = /<h1[^>]*>([^<]+)<\/h1>/i.exec(html);
    const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
    const h1Text = h1Match?.[1]?.trim();
    const titleText = titleMatch?.[1]?.trim();
    if (h1Text && !h1Text.includes('{{')) title = h1Text;
    else if (titleText && !titleText.includes('{{')) title = titleText;
    const seen = new Set<string>();
    for (const m of html.matchAll(/data-state=["']([^"']+)["'][^>]*>([^<]*)</gi)) {
      const id = m[1]?.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      states.push({ id, label: m[2]?.trim() || id });
    }
  }

  const frames: ParsedBoardFrame[] =
    states.length > 1
      ? states.slice(0, 6).map((st, idx) => {
          const col = idx % 2;
          const row = Math.floor(idx / 2);
          return {
            id: 'S-' + (idx + 1),
            title: st.label,
            stateId: st.id,
            x: 32 + col * 472,
            y: 56 + row * 348,
            w: 440,
            h: 296,
          };
        })
      : [
          {
            id: 'B-01',
            title,
            ...(states[0] ? { stateId: states[0].id } : {}),
            x: 32,
            y: 56,
            w: 640,
            h: 420,
          },
        ];

  return { title, filePath, isDcBoard, states, frames };
}
