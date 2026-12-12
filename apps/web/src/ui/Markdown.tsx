import { memo, type ReactNode } from 'react';

// The Markdown of an agent's reply (card OD-A3b). The text comes from a model, so it is never
// turned into markup: this builds React elements only (no innerHTML), raw HTML stays visible as
// words, a link is made only to the web or mail and opens in a new tab, and no image is loaded.
// Small on purpose: headings, paragraphs, lists, quotes, rules, code, bold, italics, links and
// GitHub-style tables.
// Every search ahead is bounded and nesting is capped, so hostile text cannot stall the chat.

/** How far a closing mark may be from its opening one. */
const REACH = { code: 2_000, mark: 1_000, label: 500, url: 2_048 };
/** Lists, quotes and emphasis nested deeper than this are left as text. */
const DEPTH = 6;
/** A table wider than this is left as text; rows past this many cells are too. */
const COLUMNS = 32;
const CELLS = 4_000;

const SCHEMES = new Set(['http:', 'https:', 'mailto:']);
/** The address to open, or null: only absolute web and mail addresses become links. */
function safeHref(url: string): string | null {
  if (!/^(https?:\/\/|mailto:)/i.test(url) || /[\u0000- ]/.test(url)) return null;
  try {
    return SCHEMES.has(new URL(url).protocol) ? url : null;
  } catch {
    return null;
  }
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-does={'Opens ' + href + ' in a new tab'} data-feature="F114">
      {children}
    </a>
  );
}

const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const space = (c: string | undefined) => !c || /\s/.test(c);

/** The first `find` at or after `from`, looking no further than `reach`; -1 when there is none. */
function ahead(text: string, find: string, from: number, reach: number): number {
  const at = text.slice(from, from + reach + find.length).indexOf(find);
  return at < 0 ? -1 : from + at;
}

/** Where the emphasis opened with `mark` at `open` closes, or -1. */
function closing(text: string, mark: string, open: number): number {
  const from = open + mark.length;
  if (space(text[from])) return -1;
  for (let at = ahead(text, mark, from + 1, REACH.mark); at >= 0; at = ahead(text, mark, at + 1, REACH.mark - (at - from))) {
    // A closer follows a word, and a single mark is not half of a double one.
    if (space(text[at - 1]) || text[at - 1] === '\\') continue;
    if (mark.length === 1 && (text[at + 1] === mark || text[at - 1] === mark)) continue;
    if (mark[0] === '_' && word(text[at + mark.length])) continue;
    // "**a *b***": the double mark is the last two of the run.
    if (mark.length === 2 && text[at + 2] === mark[0]) continue;
    return at;
  }
  return -1;
}

/** `[label](url "title")` starting at `open`. */
function linkAt(text: string, open: number): { label: string; url: string; end: number } | null {
  let level = 0;
  let close = -1;
  for (let i = open; i < Math.min(text.length, open + REACH.label); i++) {
    if (text[i] === '[') level++;
    else if (text[i] === ']' && --level === 0) {
      close = i;
      break;
    }
  }
  if (close < 0 || text[close + 1] !== '(') return null;
  let round = 0;
  for (let i = close + 1; i < Math.min(text.length, close + REACH.url); i++) {
    if (text[i] === '(') round++;
    else if (text[i] === ')' && --round === 0) {
      const url = text
        .slice(close + 2, i)
        .trim()
        .replace(/\s+(["']).*\1$/, '');
      return { label: text.slice(open + 1, close), url, end: i + 1 };
    }
  }
  return null;
}

const BARE = /^https?:\/\/[^\s<>"'`]{1,2048}/i;
/** A bare address without the punctuation of the sentence around it. */
function trimmed(url: string): string {
  let end = url.length;
  const count = (c: string) => url.slice(0, end).split(c).length - 1;
  while (end > 0) {
    const last = url[end - 1]!;
    if ('.,;:!?*_~'.includes(last) || (last === ')' && count(')') > count('(')) || (last === ']' && count(']') > count('['))) end--;
    else break;
  }
  return url.slice(0, end);
}

function inline(text: string, depth: number, linked = false): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = '';
  let key = 0;
  const flush = () => {
    if (plain) out.push(plain);
    plain = '';
  };
  const push = (node: ReactNode) => {
    flush();
    out.push(node);
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    if (c === '\n') {
      push(<br key={key++} />);
      i++;
      continue;
    }
    if (c === '\\' && /[\\`*_{}[\]()#+\-.!<>|~]/.test(text[i + 1] ?? '')) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      let n = 1;
      while (text[i + n] === '`') n++;
      const mark = text.slice(i, i + n);
      const end = ahead(text, mark, i + n, REACH.code);
      if (end >= 0) {
        const code = text.slice(i + n, end);
        push(<code key={key++}>{/^ .*[^ ].* $/s.test(code) ? code.slice(1, -1) : code}</code>);
        i = end + n;
      } else {
        plain += mark;
        i += n;
      }
      continue;
    }
    if (depth < DEPTH && (c === '[' || (c === '!' && text[i + 1] === '['))) {
      const image = c === '!';
      const link = linked ? null : linkAt(text, image ? i + 1 : i);
      const href = link && safeHref(link.url);
      if (link && href) {
        push(
          <Out key={key++} href={href}>
            {link.label ? inline(link.label, depth + 1, true) : href}
          </Out>,
        );
        i = link.end;
        continue;
      }
      // Not a link we make: the whole of it stays as written.
      if (link) {
        plain += text.slice(i, link.end);
        i = link.end;
        continue;
      }
    }
    if ((c === 'h' || c === 'H') && !linked && !word(text[i - 1])) {
      const found = BARE.exec(text.slice(i, i + REACH.url + 8));
      const url = found && trimmed(found[0]);
      const href = url && safeHref(url);
      if (url && href) {
        push(
          <Out key={key++} href={href}>
            {url}
          </Out>,
        );
        i += url.length;
        continue;
      }
    }
    if (c === '*' || c === '_') {
      let n = 1;
      while (text[i + n] === c) n++;
      if (depth < DEPTH && n <= 3 && !(c === '_' && word(text[i - 1]))) {
        const mark = c.repeat(Math.min(n, 2));
        const end = closing(text, mark, i);
        if (end >= 0) {
          const body = inline(text.slice(i + mark.length, end), depth + 1, linked);
          push(mark.length === 2 ? <strong key={key++}>{body}</strong> : <em key={key++}>{body}</em>);
          i = end + mark.length;
          continue;
        }
      }
      plain += text.slice(i, i + n);
      i += n;
      continue;
    }
    plain += c;
    i++;
  }
  flush();
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^([ \t]*)([-*+•]|\d{1,9}[.)])[ \t]+(.*)$/;
const blank = (line: string) => !line.trim();
const indent = (line: string) => line.length - line.trimStart().length;
const starts = (line: string) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

/** The cells of one table line: split at every unescaped pipe, the outer pipes dropped. */
function cells(line: string): string[] {
  const parts = line.trim().split(/(?<!\\)\|/);
  if (parts.length > 1 && parts[0] === '') parts.shift();
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  return parts.map((part) => part.trim().replace(/\\\|/g, '|'));
}

type Align = 'left' | 'center' | 'right' | undefined;
/** The table whose header is line `i`: its cells, and the alignment the line under it gives each. */
function tableAt(lines: string[], i: number): { head: string[]; align: Align[] } | null {
  const line = lines[i]!;
  const under = lines[i + 1];
  if (!line.includes('|') || !under?.includes('|')) return null;
  const marks = cells(under);
  if (marks.length > COLUMNS || !marks.every((mark) => /^:?-+:?$/.test(mark))) return null;
  const head = cells(line);
  if (head.length !== marks.length) return null;
  const align = marks.map((mark): Align => (mark.endsWith(':') ? (mark.startsWith(':') ? 'center' : 'right') : mark.startsWith(':') ? 'left' : undefined));
  return { head, align };
}

function blocks(lines: string[], depth: number): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = i;
    if (blank(line)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      const code: string[] = [];
      const closes = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*$');
      // A fence still arriving runs to the end.
      for (i++; i < lines.length && !closes.test(lines[i]!); i++) code.push(lines[i]!);
      i++;
      out.push(
        <pre key={key}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      // The chat sits under the screen's own headings.
      const Tag = (['h3', 'h4', 'h5'] as const)[Math.min(heading[1]!.length, 3) - 1]!;
      out.push(<Tag key={key}>{inline(heading[2]!.replace(/[ \t]+#+[ \t]*$/, ''), depth)}</Tag>);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
      continue;
    }
    if (depth < DEPTH && QUOTE.test(line)) {
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) quoted.push(lines[i]!.replace(QUOTE, ''));
      out.push(<blockquote key={key}>{blocks(quoted, depth + 1)}</blockquote>);
      continue;
    }
    const first = depth < DEPTH ? ITEM.exec(line) : null;
    if (first) {
      const numbered = /\d/.test(first[2]!);
      const level = first[1]!.length;
      const items: ReactNode[] = [];
      while (i < lines.length) {
        const item = ITEM.exec(lines[i]!);
        if (!item || item[1]!.length > level + 1 || /\d/.test(item[2]!) !== numbered || RULE.test(lines[i]!)) break;
        const own = [item[3]!];
        const nested: string[] = [];
        // What is indented under the item belongs to it; a blank line only when more follows.
        for (i++; i < lines.length; i++) {
          const next = lines[i]!;
          if (blank(next)) {
            const after = lines[i + 1];
            if (after === undefined || blank(after) || indent(after) <= level + 1) break;
            nested.push('');
          } else if (indent(next) > level + 1) {
            if (nested.length || starts(next.trimStart())) nested.push(next);
            else own.push(next.trim());
          } else break;
        }
        const cut = Math.min(...nested.filter((l) => !blank(l)).map(indent));
        items.push(
          <li key={items.length}>
            {inline(own.join('\n'), depth)}
            {nested.length ? blocks(nested.map((l) => l.slice(cut)), depth + 1) : null}
          </li>,
        );
        // One blank line between two items keeps the list going.
        if (i + 1 < lines.length && blank(lines[i]!) && ITEM.test(lines[i + 1]!)) i++;
      }
      const from = parseInt(first[2]!, 10);
      out.push(
        numbered ? (
          <ol key={key} start={from === 1 ? undefined : from}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        ),
      );
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      const { head, align } = table;
      const style = (n: number) => (align[n] ? { textAlign: align[n] } : undefined);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|') && !starts(lines[i]!) && (rows.length + 1) * head.length <= CELLS; i++) rows.push(cells(lines[i]!));
      out.push(
        <div key={key} className="ap-md-table">
          <table>
            <thead>
              <tr>
                {head.map((cell, n) => (
                  <th key={n} style={style(n)}>
                    {inline(cell, depth)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, n) => (
                    <td key={n} style={style(n)}>
                      {inline(row[n] ?? '', depth)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const paragraph = [line.trim()];
    for (i++; i < lines.length && !blank(lines[i]!) && !(depth < DEPTH && starts(lines[i]!)) && !tableAt(lines, i); i++) paragraph.push(lines[i]!.trim());
    out.push(<p key={key}>{inline(paragraph.join('\n'), depth)}</p>);
  }
  return out;
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="ap-md">{blocks(text.replace(/\r\n?/g, '\n').split('\n'), 0)}</div>;
});
