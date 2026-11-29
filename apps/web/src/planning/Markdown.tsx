import { Fragment, type ReactNode } from 'react';

// Markdown written by a model, drawn as React elements (card OD-A7). No HTML is ever parsed: a tag
// in the text stays text. Only web addresses become links, and no image is loaded. Covers what the
// planning prompt asks for: headings, paragraphs, lists, quotes, rules, code and tables.

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(\S(?:[\s\S]*?\S)?)\*\*|__(\S(?:[\s\S]*?\S)?)__|(?<![*\w])\*(\S(?:[^*]*?\S)?)\*(?![*\w])|(?<!\w)_(\S(?:[^_]*?\S)?)_(?!\w)|!?\[([^\]]*)\]\(\s*([^()\s]+(?:\([^()\s]*\))?)(?:\s+"[^"]*")?\s*\)/;
const WEB = /^https?:\/\//i;

function inline(text: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  for (let key = 0; rest; key += 1) {
    const m = depth < 4 ? INLINE.exec(rest) : null;
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index) out.push(rest.slice(0, m.index));
    const [all, , code, bold, bold2, em, em2, label, href] = m;
    if (code !== undefined) out.push(<code key={key}>{code}</code>);
    else if (bold !== undefined || bold2 !== undefined) out.push(<strong key={key}>{inline((bold ?? bold2)!, depth + 1)}</strong>);
    else if (em !== undefined || em2 !== undefined) out.push(<em key={key}>{inline((em ?? em2)!, depth + 1)}</em>);
    else if (href && WEB.test(href))
      out.push(
        <a key={key} href={href} target="_blank" rel="noopener noreferrer">
          {label || href}
        </a>,
      );
    else out.push(label || all);
    rest = rest.slice(m.index + all.length);
  }
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?/;
const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const REQUIREMENT = /^(R-\d+)\b/;

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const tableAt = (lines: string[], i: number) => lines[i]!.includes('|') && DIVIDER.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-');
const startsBlock = (lines: string[], i: number) => {
  const line = lines[i]!;
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line) || tableAt(lines, i);
};

interface Item {
  text: string[];
  indent: number;
  ordered: boolean;
}

/** A run of list lines as nested lists: a deeper indent belongs to the item above. */
function list(items: Item[], key: number): ReactNode {
  const base = items[0]!.indent;
  const rows: { item: Item; inside: Item[] }[] = [];
  for (const item of items) {
    if (item.indent <= base || !rows.length) rows.push({ item, inside: [] });
    else rows.at(-1)!.inside.push(item);
  }
  const Tag = items[0]!.ordered ? 'ol' : 'ul';
  return (
    <Tag key={key}>
      {rows.map((row, i) => (
        <li key={i}>
          {inline(row.item.text.join(' '))}
          {row.inside.length ? list(row.inside, 0) : null}
        </li>
      ))}
    </Tag>
  );
}

function blocks(lines: string[], depth: number): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = i;
    if (!line.trim()) {
      i += 1;
    } else if (FENCE.test(line)) {
      const fence = FENCE.exec(line)![1]!;
      const body: string[] = [];
      for (i += 1; i < lines.length && !lines[i]!.trim().startsWith(fence); i += 1) body.push(lines[i]!);
      i += 1;
      out.push(
        <pre key={key} className="ap-live-source">
          {body.join('\n')}
        </pre>,
      );
    } else if (HEADING.test(line)) {
      const [, marks, text] = HEADING.exec(line)!;
      // The screen has its own h1: the document's headings start one level down.
      const Tag = (['h2', 'h3', 'h4'] as const)[Math.min(marks!.length, 3) - 1]!;
      const requirement = REQUIREMENT.exec(text!)?.[1];
      out.push(
        <Tag key={key} {...(requirement ? { 'data-req': requirement } : {})}>
          {inline(text!)}
        </Tag>,
      );
      i += 1;
    } else if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i += 1;
    } else if (QUOTE.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i += 1) body.push(lines[i]!.replace(QUOTE, ''));
      out.push(<blockquote key={key}>{depth < 4 ? blocks(body, depth + 1) : body.join(' ')}</blockquote>);
    } else if (ITEM.test(line)) {
      const items: Item[] = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]!);
        if (m) items.push({ indent: m[1]!.length, ordered: m[3] !== undefined, text: [m[4]!] });
        else if (/^\s+\S/.test(lines[i]!) && !FENCE.test(lines[i]!)) items.at(-1)!.text.push(lines[i]!.trim());
        else break;
        i += 1;
      }
      out.push(list(items, key));
    } else if (tableAt(lines, i)) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|') && lines[i]!.trim(); i += 1) rows.push(cells(lines[i]!));
      out.push(
        <div key={key} className="ap-live-table">
          <table>
            <thead>
              <tr>
                {head.map((c, n) => (
                  <th key={n}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, n) => (
                    <td key={n}>{inline(row[n] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      // A paragraph: its lines up to a blank one or the next block. A line starting with a label
      // such as "Why:" stays on its own line, as the planning files write them.
      const body = [line.trim()];
      for (i += 1; i < lines.length && lines[i]!.trim() && !startsBlock(lines, i); i += 1) body.push(lines[i]!.trim());
      out.push(
        <p key={key}>
          {body.map((part, n) => (
            <Fragment key={n}>
              {n ? LABELLED.test(part) ? <br /> : ' ' : null}
              {inline(part)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return out;
}

const LABELLED = /^(?:\*\*)?[A-Z][A-Za-z ]{1,24}(?:\*\*)?:/;

export function Markdown({ text }: { text: string }) {
  return <div className="ap-live-md">{blocks(text.replace(/\r\n?/g, '\n').split('\n'), 0)}</div>;
}
