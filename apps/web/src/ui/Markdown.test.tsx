// @vitest-environment jsdom
// OD-A3b: the live chat draws the assistant's Markdown. The text comes from a model, so it must
// never become markup: React elements only, and only web and mail links.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);
/** The drawn element tree, to count what was really made rather than match the string. */
const dom = (text: string): HTMLElement => new DOMParser().parseFromString(html(text), 'text/html').body;
const all = (box: HTMLElement, selector: string) => [...box.querySelectorAll(selector)].map((el) => el.textContent);

describe('Markdown: what a reply uses', () => {
  it('draws headings, one level under the chat, never an h1 or h2', () => {
    const box = dom('# One\n## Two\n### Three ###\n###### Six\n#hashtag');
    expect(all(box, 'h3')).toEqual(['One']);
    expect(all(box, 'h4')).toEqual(['Two']);
    expect(all(box, 'h5')).toEqual(['Three', 'Six']);
    expect(box.querySelector('h1, h2')).toBeNull();
    expect(all(box, 'p')).toEqual(['#hashtag']);
  });

  it('draws bold, italics and inline code, and leaves snake_case and sums alone', () => {
    const box = dom('**Bold** and __also__, *slanted* and _this_, `a **b** <c>`.\nsnake_case_name, 2 * 3 * 4, a ** b');
    expect(all(box, 'strong')).toEqual(['Bold', 'also']);
    expect(all(box, 'em')).toEqual(['slanted', 'this']);
    expect(all(box, 'code')).toEqual(['a **b** <c>']);
    expect(box.textContent).toContain('snake_case_name, 2 * 3 * 4, a ** b');
  });

  it('nests emphasis and keeps escaped marks', () => {
    const box = dom('**bold with *slant* and `code`** and \\*not slanted\\*');
    expect(box.querySelector('strong em')?.textContent).toBe('slant');
    expect(box.querySelector('strong code')?.textContent).toBe('code');
    expect(box.textContent).toContain('*not slanted*');
    expect(box.querySelectorAll('em')).toHaveLength(1);
  });

  it('keeps the line breaks of a paragraph and splits paragraphs at blank lines', () => {
    const box = dom('first line\nsecond line\n\nnext paragraph');
    expect(box.querySelectorAll('p')).toHaveLength(2);
    expect(box.querySelectorAll('p br')).toHaveLength(1);
  });

  it('draws bulleted and numbered lists, nested ones inside their item', () => {
    const box = dom('Changes:\n- **one**\n- two\n  - two a\n  - two b\n- three\n  more of three\n\n3. third\n4. fourth\n• dot');
    expect(box.querySelectorAll(':scope > div > ul')).toHaveLength(2);
    expect(all(box, 'ul ul li')).toEqual(['two a', 'two b']);
    expect(box.querySelector('li strong')?.textContent).toBe('one');
    expect(box.textContent).toContain('threemore of three');
    expect(box.querySelector('ol')?.getAttribute('start')).toBe('3');
    expect(all(box, 'ol li')).toEqual(['third', 'fourth']);
  });

  it('draws fenced code as written, also while its end has not arrived', () => {
    const box = dom('```html\n<b>**x**</b>\n\n- y\n```\nafter\n~~~\nstill coming');
    expect(all(box, 'pre code')).toEqual(['<b>**x**</b>\n\n- y', 'still coming']);
    expect(box.querySelector('pre b, pre strong, pre li')).toBeNull();
    expect(all(box, 'p')).toEqual(['after']);
  });

  it('draws quotes and rules', () => {
    const box = dom('> quoted **words**\n> more\n\n---\nend');
    expect(box.querySelector('blockquote strong')?.textContent).toBe('words');
    expect(box.querySelectorAll('hr')).toHaveLength(1);
  });

  it('draws a GitHub table as a table, with its alignment and inline marks', () => {
    const box = dom(['Before', '| Item | Qty | Cost | Note |', '|:-----|:---:|-----:|------|', '| **Bolt** | 2 | `4 | 5` a\\|b | [doc](https://example.com) |', '| Nut |', '', 'After'].join('\n'));
    expect(box.querySelectorAll('table')).toHaveLength(1);
    expect(all(box, 'thead th')).toEqual(['Item', 'Qty', 'Cost', 'Note']);
    expect(box.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(box.querySelector('tbody strong')?.textContent).toBe('Bolt');
    expect([...box.querySelectorAll('thead th')].map((th) => th.getAttribute('style'))).toEqual(['text-align:left', 'text-align:center', 'text-align:right', null]);
    // A short row is filled up to the header's width.
    expect(box.querySelectorAll('tbody tr:last-child td')).toHaveLength(4);
    expect(all(box, 'p')).toEqual(['Before', 'After']);
  });

  it('keeps an escaped pipe inside its cell and drops cells past the header', () => {
    const box = dom('a | b\n--- | ---\nx \\| y | z | extra');
    expect(all(box, 'td')).toEqual(['x | y', 'z']);
  });

  it('leaves text with pipes that is no table as written', () => {
    for (const source of ['a | b', 'a | b\nc | d', '| a | b |\n|---|', 'a\n---', '| a |\n| x |']) {
      expect(dom(source).querySelector('table'), source).toBeNull();
    }
    expect(dom('```\n| a |\n|---|\n```').querySelector('table')).toBeNull();
  });

  it('never turns a table cell into markup', () => {
    const box = dom('| <img src=x onerror=alert(1)> | b |\n|---|---|\n| [x](javascript:alert(1)) | <script>1</script> |');
    expect(box.querySelector('img, script, a')).toBeNull();
    expect(box.textContent).toContain('<script>1</script>');
  });

  it('opens links in a new tab with rel=noopener, written or bare', () => {
    const box = dom('[the **docs**](https://example.com/a_(b) "Title") and https://example.com/x?q=1_2). Mail [us](mailto:a@example.com)');
    const links = [...box.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a_(b)', 'https://example.com/x?q=1_2', 'mailto:a@example.com']);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('data-does')).toContain('new tab');
      expect(a.getAttribute('data-feature')).toBe('F114');
    }
    expect(links[0]!.querySelector('strong')?.textContent).toBe('docs');
    expect(box.textContent).toContain('). Mail');
  });
});

describe('Markdown: the text of a model is never markup', () => {
  it('shows raw HTML as words', () => {
    const source = '<script>window.pwned = 1</script>\n<img src=x onerror="alert(1)">\n**<iframe src="https://example.com"></iframe>**\n# <style>*{}</style>';
    const box = dom(source);
    expect(box.querySelector('script, img, iframe, style')).toBeNull();
    expect(box.textContent).toContain('<script>window.pwned = 1</script>');
    expect(box.textContent).toContain('onerror="alert(1)"');
  });

  it('makes no link to anything but the web and mail', () => {
    const box = dom(
      [
        '[a](javascript:alert(1))',
        '[b](JaVaScRiPt:alert(1))',
        '[c]( data:text/html,<script>1</script>)',
        '[d](vbscript:x)',
        '[e](/projects)',
        '[f](index.html)',
        '[g](//example.com/x)',
        '[h](file:///etc/passwd)',
        '<javascript:alert(1)>',
      ].join('\n'),
    );
    expect(box.querySelector('a')).toBeNull();
    expect(box.textContent).toContain('[a](javascript:alert(1))');
  });

  it('loads no image: a picture becomes a link a person can choose to open', () => {
    const box = dom('![chart](https://example.com/c.png) ![x](javascript:1)');
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('a')?.textContent).toBe('chart');
    expect(box.querySelectorAll('a')).toHaveLength(1);
  });

  it('stays fast and shallow on hostile input', () => {
    for (const source of ['['.repeat(50_000), '**a '.repeat(20_000), '`'.repeat(30_001), '>'.repeat(20_000) + ' x', '*_'.repeat(20_000), '[a]('.repeat(10_000), ' '.repeat(50_000) + 'x |\n' + ' '.repeat(50_000) + 'x |', '| a |\n|' + ' '.repeat(50_000) + 'x', '|a'.repeat(20_000) + '\n' + '|-'.repeat(20_000), '|a|b|c|d|e|f|g|h|\n|-|-|-|-|-|-|-|-|\n' + '|\n'.repeat(20_000), Array.from({ length: 400 }, (_, i) => ' '.repeat(i) + '- x').join('\n')]) {
      const started = Date.now();
      const out = html(source);
      expect(out.length).toBeGreaterThan(0);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });
});
