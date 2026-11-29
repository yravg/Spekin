// The changed lines between two revisions of a page (S33, card OD-A4): the longest common run of
// lines is kept, the rest is taken out or put in.

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  /** Line numbers, from 1; null on the side that does not have the line. */
  left: number | null;
  right: number | null;
  text: string;
}

export type FoldedLine = DiffLine | { kind: 'skip'; count: number };

/** The most cells of the comparison table: past this the changed middle is shown as a rewrite. */
const CELLS = 4_000_000;

const split = (text: string) => text.replace(/\r\n?/g, '\n').split('\n');

export function diffLines(a: string, b: string): DiffLine[] {
  const x = split(a);
  const y = split(b);
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const n = x.length - head - tail;
  const m = y.length - head - tail;

  const out: DiffLine[] = [];
  const same = (i: number, j: number) => out.push({ kind: 'same', left: i + 1, right: j + 1, text: x[i]! });
  const del = (i: number) => out.push({ kind: 'del', left: i + 1, right: null, text: x[i]! });
  const add = (j: number) => out.push({ kind: 'add', left: null, right: j + 1, text: y[j]! });

  for (let i = 0; i < head; i++) same(i, i);
  if (n * m > CELLS) {
    for (let i = 0; i < n; i++) del(head + i);
    for (let j = 0; j < m; j++) add(head + j);
  } else {
    // common[i][j]: lines shared by x from i and y from j, in the changed middle.
    const width = m + 1;
    const common = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        common[i * width + j] = x[head + i] === y[head + j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && x[head + i] === y[head + j]) same(head + i++, head + j++);
      else if (i < n && (j === m || common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) del(head + i++);
      else add(head + j++);
    }
  }
  for (let k = tail; k > 0; k--) same(x.length - k, y.length - k);
  return out;
}

/** Long unchanged stretches become one "skip" line; `context` lines stay beside each change. */
export function foldDiff(lines: DiffLine[], context = 2): FoldedLine[] {
  const keep = new Uint8Array(lines.length);
  lines.forEach((line, i) => {
    if (line.kind === 'same') return;
    keep.fill(1, Math.max(0, i - context), Math.min(lines.length, i + context + 1));
  });
  const out: FoldedLine[] = [];
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) {
      out.push(lines[i++]!);
      continue;
    }
    let end = i;
    while (end < lines.length && !keep[end]) end++;
    // Folding one line saves nothing.
    if (end - i === 1) out.push(lines[i]!);
    else out.push({ kind: 'skip', count: end - i });
    i = end;
  }
  return out;
}
