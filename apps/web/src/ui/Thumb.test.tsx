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
});
