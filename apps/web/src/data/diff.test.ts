// OD-A4 S33: the changed lines between two revisions of a page.
import { describe, expect, it } from 'vitest';
import { diffLines, foldDiff } from './diff';

const seen = (a: string, b: string) => diffLines(a, b).map((l) => (l.kind === 'same' ? ' ' : l.kind === 'add' ? '+' : '-') + l.text);

describe('diffLines', () => {
  it('shows what was taken out and put in, in order, with the line numbers of each side', () => {
    expect(seen('a\nb\nc', 'a\nB\nc\nd')).toEqual([' a', '-b', '+B', ' c', '+d']);
    expect(diffLines('a\nb\nc', 'a\nB\nc\nd').map((l) => [l.left, l.right])).toEqual([
      [1, 1],
      [2, null],
      [null, 2],
      [3, 3],
      [null, 4],
    ]);
  });
  it('is empty of changes for equal text, whatever the line endings', () => {
    expect(diffLines('a\r\nb\n', 'a\nb\n').every((l) => l.kind === 'same')).toBe(true);
  });
  it('keeps the lines both sides share around a change in the middle', () => {
    expect(seen('x\n1\n2\ny', 'x\n2\n3\ny')).toEqual([' x', '-1', ' 2', '+3', ' y']);
  });
  it('gives up on the shared lines of a very large rewrite instead of freezing the page', () => {
    const a = Array.from({ length: 4000 }, (_, i) => 'a' + i).join('\n');
    const b = Array.from({ length: 4000 }, (_, i) => 'b' + i).join('\n');
    const lines = diffLines(a, b);
    expect(lines.filter((l) => l.kind === 'del')).toHaveLength(4000);
    expect(lines.filter((l) => l.kind === 'add')).toHaveLength(4000);
  });
});

describe('foldDiff', () => {
  it('folds long unchanged stretches, keeping two lines beside each change', () => {
    const a = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].join('\n');
    const folded = foldDiff(diffLines(a, a.replace('5', 'five')));
    expect(folded.map((l) => (l.kind === 'skip' ? 'skip ' + l.count : l.text))).toEqual(['skip 2', '3', '4', '5', 'five', '6', '7', 'skip 2']);
  });
});
