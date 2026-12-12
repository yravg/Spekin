// @vitest-environment jsdom
// Model Markdown is drawn as elements, never as HTML (card OD-A7).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

const draw = (text: string) => new DOMParser().parseFromString(renderToStaticMarkup(<Markdown text={text} />), 'text/html').body;

describe('Markdown (OD-A7)', () => {
  it('draws headings, paragraphs, lists, code and tables', () => {
    const box = draw(
      [
        '# Pitch',
        '',
        'A **weekly** view with `tonnage` and *budget*,',
        'on one page.',
        '',
        '- one',
        '  - inside',
        '- two',
        '',
        '1. first',
        '',
        '> quoted',
        '',
        '---',
        '',
        '```',
        '<b>code</b>',
        '```',
        '',
        '| Id | State |',
        '|----|:-----:|',
        '| D-001 | open |',
      ].join('\n'),
    );
    expect(box.querySelector('h2')?.textContent).toBe('Pitch');
    expect(box.querySelector('p strong')?.textContent).toBe('weekly');
    expect(box.querySelector('p code')?.textContent).toBe('tonnage');
    expect(box.querySelector('p em')?.textContent).toBe('budget');
    expect(box.querySelector('p')?.textContent).toContain('budget, on one page.');
    expect([...box.querySelectorAll('ul > li')].map((li) => li.firstChild?.textContent)).toEqual(['one', 'inside', 'two']);
    expect(box.querySelector('ul ul li')?.textContent).toBe('inside');
    expect(box.querySelector('ol li')?.textContent).toBe('first');
    expect(box.querySelector('blockquote')?.textContent).toBe('quoted');
    expect(box.querySelector('hr')).not.toBeNull();
    expect(box.querySelector('pre')?.textContent).toBe('<b>code</b>');
    expect([...box.querySelectorAll('th')].map((c) => c.textContent)).toEqual(['Id', 'State']);
    expect([...box.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['D-001', 'open']);
  });

  it('shows model HTML as text and links only to web addresses', () => {
    const box = draw('<img src=x onerror=alert(1)> <script>x()</script>\n\n[bad](javascript:alert(1)) [good](https://example.com/a) ![pic](https://example.com/p.png)');
    expect(box.querySelector('img, script')).toBeNull();
    expect(box.textContent).toContain('<script>x()</script>');
    const links = [...box.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a', 'https://example.com/p.png']);
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
    expect(box.textContent).toContain('bad');
  });

  it('marks each requirement heading with its stable id', () => {
    const box = draw('## Requirements\n\n### R-001: Weekly view\ntext\n\n### R-002 Export');
    expect([...box.querySelectorAll('[data-req]')].map((h) => h.getAttribute('data-req'))).toEqual(['R-001', 'R-002']);
  });

  it('ends on text the model left unfinished', () => {
    expect(draw('```js\nopen').querySelector('pre')?.textContent).toBe('open');
    expect(draw('**not closed').textContent).toBe('**not closed');
    expect(draw('|').textContent).toBe('|');
    expect(draw('#').textContent).toBe('#');
  });
});
