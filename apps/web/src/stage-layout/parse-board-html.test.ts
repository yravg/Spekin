import { describe, expect, it } from 'vitest';
import { encodeRelPath, parseBoardHtml } from './parse-board-html';

describe('parseBoardHtml', () => {
  it('extracts title and multiple states from a .dc.html board', () => {
    const html = [
      '<!doctype html><html><head><title>Pricing board</title></head><body>',
      '<h1 class="ttl">Pricing tiers</h1>',
      '<button data-state="monthly">Monthly billing</button>',
      '<button data-state="annual">Annual billing</button>',
      '</body></html>',
    ].join('');
    const parsed = parseBoardHtml(html, 'docs/design/Pricing.dc.html');
    expect(parsed.isDcBoard).toBe(true);
    expect(parsed.title).toBe('Pricing tiers');
    expect(parsed.states).toEqual([
      { id: 'monthly', label: 'Monthly billing' },
      { id: 'annual', label: 'Annual billing' },
    ]);
    expect(parsed.frames.length).toBe(2);
    expect(parsed.frames[0]?.stateId).toBe('monthly');
    expect(parsed.frames[1]?.stateId).toBe('annual');
  });

  it('produces a single frame for a plain HTML wireframe', () => {
    const html = '<!doctype html><html><head><title>Checkout wireframe</title></head><body><main>Hello</main></body></html>';
    const parsed = parseBoardHtml(html, 'wireframes/checkout.html');
    expect(parsed.isDcBoard).toBe(false);
    expect(parsed.title).toBe('Checkout wireframe');
    expect(parsed.frames.length).toBe(1);
    expect(parsed.frames[0]?.id).toBe('B-01');
  });

  it('encodes relative file paths segment by segment', () => {
    expect(encodeRelPath('docs/design/My Board.dc.html')).toBe('docs/design/My%20Board.dc.html');
  });
});
