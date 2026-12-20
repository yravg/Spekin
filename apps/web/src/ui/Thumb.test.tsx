// @vitest-environment jsdom
// Unit tests for shared ui/Thumb (Wave A): image, iframe-preview, and markdown-snippet modes,
// IntersectionObserver gating with unmount off-screen, pointer-events shield, error fallbacks,
// and accessible labels.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractMarkdownSnippet, Thumb } from './Thumb';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type IOEntry = { target: Element; isIntersecting: boolean };
type IOCallback = (entries: IOEntry[]) => void;

let mounted: Array<{ el: HTMLElement; root: Root }> = [];
const origIO = globalThis.IntersectionObserver;

function installMockIO() {
  const callbacks = new Map<Element, IOCallback>();
  class MockIntersectionObserver {
    private cb: IOCallback;
    constructor(cb: IOCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      callbacks.set(target, this.cb);
    }
    unobserve(target: Element) {
      callbacks.delete(target);
    }
    disconnect() {
      for (const [el, cb] of callbacks) {
        if (cb === this.cb) callbacks.delete(el);
      }
    }
  }
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
  return {
    trigger(target: Element, isIntersecting: boolean) {
      const cb = callbacks.get(target);
      if (!cb) throw new Error('element is not observed');
      cb([{ target, isIntersecting }]);
    },
    observedCount: () => callbacks.size,
  };
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error('Expected ' + label);
  return value;
}

async function draw(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  mounted.push({ el, root });
  return el;
}

afterEach(async () => {
  for (const m of mounted) {
    await act(async () => m.root.unmount());
    m.el.remove();
  }
  mounted = [];
  globalThis.IntersectionObserver = origIO;
});

describe('ui/Thumb', () => {
  it('image mode renders lazy image, fires onOpen, and falls back to extension on error', async () => {
    const onOpen = vi.fn();
    const el = await draw(
      <Thumb mode="image" path="assets/hero-shot.png" src="/raw/assets/hero-shot.png" feature="F628" onOpen={onOpen} />,
    );

    const btn = must(el.querySelector('button.lp-dthumb-media'), 'thumb button') as HTMLButtonElement;
    expect(btn.getAttribute('data-thumb-mode')).toBe('image');
    expect(btn.getAttribute('aria-label')).toBe('Open visual asset hero-shot.png');

    const img = must(el.querySelector('img.lp-dthumb-img'), 'img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/raw/assets/hero-shot.png');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.getAttribute('alt')).toBe('hero-shot.png');

    await act(async () => btn.click());
    expect(onOpen).toHaveBeenCalledTimes(1);

    await act(async () => {
      img.dispatchEvent(new Event('error'));
    });
    expect(el.querySelector('img')).toBeNull();
    expect(btn.textContent).toContain('PNG');
  });

  it('iframe-preview mode gates iframe via IntersectionObserver, unmounts off-screen, and shields pointer events', async () => {
    const io = installMockIO();
    const el = await draw(
      <Thumb mode="iframe-preview" path="design/S01-home.dc.html" src="/raw/design/S01-home.dc.html" />,
    );

    // Without onOpen, renders a non-interactive container (safe inside outer buttons).
    expect(el.querySelector('button')).toBeNull();
    const host = must(el.querySelector('[data-thumb-mode="iframe-preview"]'), 'host');
    expect(host.getAttribute('role')).toBe('img');
    expect(host.getAttribute('aria-label')).toBe('Canvas board: S01-home.dc.html');
    expect(io.observedCount()).toBe(1);
    expect(el.querySelector('iframe')).toBeNull();
    expect(host.querySelector('.lp-dthumb-shield')).toBeTruthy();

    await act(async () => io.trigger(host, true));
    const frame = must(el.querySelector('iframe.lp-dthumb-frame'), 'iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(frame.getAttribute('tabindex')).toBe('-1');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.style.transform).toMatch(/^scale\(/);

    await act(async () => {
      frame.dispatchEvent(new Event('load'));
    });
    expect(frame.classList.contains('is-ready')).toBe(true);

    await act(async () => io.trigger(host, false));
    expect(el.querySelector('iframe')).toBeNull();
  });

  it('markdown-snippet mode extracts title, first heading, status, and renders body via ui/Markdown', async () => {
    const md = [
      '---',
      'title: PadelKita Spec',
      'status: Accepted',
      '---',
      '# PadelKita Spec',
      '## Booking Flow',
      'Players reserve courts with **instant confirmation** and `QR` check-in.',
    ].join('\n');

    const parsed = extractMarkdownSnippet(md, 'spec.md');
    expect(parsed.title).toBe('PadelKita Spec');
    expect(parsed.heading).toBe('Booking Flow');
    expect(parsed.status).toBe('Accepted');
    expect(parsed.excerpt).toContain('instant confirmation');

    const el = await draw(<Thumb mode="markdown-snippet" path="docs/spec.md" markdown={md} />);
    expect(el.querySelector('.lp-dthumb-md-title')?.textContent).toBe('PadelKita Spec');
    expect(el.querySelector('.lp-dthumb-md-status')?.textContent).toBe('Accepted');
    expect(el.querySelector('.lp-dthumb-md-h')?.textContent).toBe('Booking Flow');
    expect(el.querySelector('.ap-md strong')?.textContent).toBe('instant confirmation');
    expect(el.querySelector('.ap-md code')?.textContent).toBe('QR');
  });

  it('markdown-snippet mode handles loading and empty fallback cleanly', async () => {
    const elLoading = await draw(<Thumb mode="markdown-snippet" path="docs/plan.md" markdown={null} loading />);
    expect(elLoading.textContent).toContain('Loading…');

    const elEmpty = await draw(<Thumb mode="markdown-snippet" path="docs/plan.md" markdown={null} />);
    expect(elEmpty.textContent).toContain('MD');
  });

  it('Wave C: reveals magnified preview pane on hover and keyboard focus across image, iframe-preview, and markdown-snippet modes, and dismisses on Escape', async () => {
    // 1. Image mode (with onOpen button): hover reveals magnifier, mouseleave hides, focus reveals, Escape dismisses.
    const elImg = await draw(
      <Thumb mode="image" path="assets/board-shot.png" src="/raw/assets/board-shot.png" feature="F628" onOpen={vi.fn()} />,
    );
    const imgBtn = must(elImg.querySelector('button.lp-dthumb-media'), 'image thumb button') as HTMLButtonElement;
    expect(document.querySelector('[data-thumb-zoom="image"]')).toBeNull();

    await act(async () => {
      imgBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 180, clientY: 160 }));
    });
    const zoomImgPane = must(document.querySelector('[data-thumb-zoom="image"]'), 'image zoom pane') as HTMLElement;
    expect(zoomImgPane.getAttribute('role')).toBe('tooltip');
    expect(zoomImgPane.getAttribute('aria-label')).toBe('Magnified preview of board-shot.png');
    expect(imgBtn.getAttribute('aria-describedby')).toBe(zoomImgPane.id);
    const zoomImg = must(zoomImgPane.querySelector('img.lp-dthumb-zoom-img'), 'magnified img');
    expect(zoomImg.getAttribute('src')).toBe('/raw/assets/board-shot.png');

    await act(async () => {
      imgBtn.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="image"]')).toBeNull();

    // Keyboard focus reveals the same pane; Escape dismisses it while keeping accurate aria-label.
    await act(async () => {
      imgBtn.focus();
    });
    expect(document.querySelector('[data-thumb-zoom="image"]')).not.toBeNull();
    expect(imgBtn.getAttribute('aria-label')).toBe('Open visual asset board-shot.png');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="image"]')).toBeNull();

    await act(async () => {
      imgBtn.blur();
    });

    // 2. Iframe-preview mode inside an outer button (Home ProjectCard / LinkedCard pattern):
    // outer button focus reveals the magnified scaled iframe without nesting buttons, Escape dismisses.
    installMockIO();
    const elFrame = await draw(
      <button type="button" className="int-th" aria-label="Open PadelKita" data-does="Opens PadelKita">
        <Thumb mode="iframe-preview" path="design/S01-home.dc.html" src="/raw/design/S01-home.dc.html" className="int-th-live" />
      </button>,
    );
    const outerBtn = must(elFrame.querySelector('button.int-th'), 'outer project card button') as HTMLButtonElement;
    const innerHost = must(elFrame.querySelector('[data-thumb-mode="iframe-preview"]'), 'inner thumb host');
    expect(innerHost.getAttribute('tabindex')).toBeNull();

    await act(async () => {
      outerBtn.focus();
    });
    const zoomFramePane = must(document.querySelector('[data-thumb-zoom="iframe-preview"]'), 'iframe zoom pane');
    expect(zoomFramePane.getAttribute('aria-label')).toBe('Magnified preview of S01-home.dc.html');
    expect(outerBtn.getAttribute('aria-describedby')).toBe(zoomFramePane.id);
    const zoomIframe = must(zoomFramePane.querySelector('iframe.lp-dthumb-zoom-frame'), 'magnified iframe') as HTMLIFrameElement;
    expect(zoomIframe.getAttribute('src')).toBe('/raw/design/S01-home.dc.html');
    expect(zoomIframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(zoomIframe.style.transform).toMatch(/^scale\(/);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="iframe-preview"]')).toBeNull();

    // 3. Standalone markdown-snippet mode (Delivery / Files preview pattern): keyboard focusable, renders full markdown excerpt.
    const md = [
      '# Architecture ADR',
      'Status: Accepted',
      '## Storage Engine',
      'Uses **SQLite WAL** with deterministic `sha256` content addressing.',
      '- Zero external daemon dependencies.',
      '- Atomic revision snapshots per accept.',
    ].join('\n');
    const elMd = await draw(<Thumb mode="markdown-snippet" path="docs/adr-01.md" markdown={md} />);
    const mdHost = must(elMd.querySelector('[data-thumb-mode="markdown-snippet"]'), 'markdown host') as HTMLElement;
    expect(mdHost.getAttribute('tabindex')).toBe('0');

    await act(async () => {
      mdHost.focus();
    });
    const zoomMdPane = must(document.querySelector('[data-thumb-zoom="markdown-snippet"]'), 'markdown zoom pane');
    expect(zoomMdPane.getAttribute('aria-label')).toBe('Magnified preview of adr-01.md');
    expect(zoomMdPane.querySelector('.lp-dthumb-zoom-title')?.textContent).toBe('Architecture ADR');
    expect(zoomMdPane.querySelector('.ap-md strong')?.textContent).toBe('SQLite WAL');
    expect(zoomMdPane.textContent).toContain('Atomic revision snapshots per accept.');

    await act(async () => {
      mdHost.blur();
    });
    expect(document.querySelector('[data-thumb-zoom="markdown-snippet"]')).toBeNull();
  });

  it('Wave C: respects magnify={false} opt-out and clamps pane bounds inside 2040x1000 and 390px viewports', async () => {
    const elOff = await draw(
      <Thumb mode="image" path="assets/no-zoom.png" src="/raw/assets/no-zoom.png" magnify={false} onOpen={vi.fn()} />,
    );
    const btnOff = must(elOff.querySelector('button.lp-dthumb-media'), 'no-zoom button') as HTMLButtonElement;
    await act(async () => {
      btnOff.focus();
      btnOff.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 100, clientY: 100 }));
    });
    expect(document.querySelector('[data-thumb-zoom]')).toBeNull();

    // Verify zero horizontal overflow clamping at 390-wide mobile and 2040x1000 wide desktop.
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });

      const el390 = await draw(
        <Thumb mode="image" path="assets/mobile.png" src="/raw/assets/mobile.png" onOpen={vi.fn()} />,
      );
      const btn390 = must(el390.querySelector('button.lp-dthumb-media'), '390 button') as HTMLButtonElement;
      await act(async () => {
        btn390.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 380, clientY: 820 }));
      });
      const pane390 = must(document.querySelector('[data-thumb-zoom="image"]'), '390 pane') as HTMLElement;
      const left390 = parseFloat(pane390.style.left);
      const width390 = parseFloat(pane390.style.width);
      expect(left390).toBeGreaterThanOrEqual(12);
      expect(left390 + width390).toBeLessThanOrEqual(390 - 12);

      await act(async () => {
        btn390.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      });

      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2040 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
      await act(async () => {
        btn390.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 2020, clientY: 960 }));
      });
      const pane2040 = must(document.querySelector('[data-thumb-zoom="image"]'), '2040 pane') as HTMLElement;
      const left2040 = parseFloat(pane2040.style.left);
      const width2040 = parseFloat(pane2040.style.width);
      expect(left2040).toBeGreaterThanOrEqual(12);
      expect(left2040 + width2040).toBeLessThanOrEqual(2040 - 12);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origW });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origH });
    }
  });
});
