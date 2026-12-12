// @vitest-environment jsdom
// Demo projects stay in live mode (owner rule, 12 Dec 2026; replaces OD-A8's "not on this computer").
// Meranti Yard opens the interactive sample screens, read from the Rust server's seeded sample; the
// other demo cards open Meranti Yard too, the same as in sample mode.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let routes: typeof import('./routes').routes;
let container: HTMLDivElement;
let root: Root;
let at = '';
const fetched = vi.fn(async () => new Response('{}', { status: 500 }));

beforeAll(async () => {
  vi.stubEnv('VITE_SPK_DATA', 'api');
  vi.stubGlobal('fetch', fetched);
  ({ routes } = await import('./routes'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function open(path: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // useRoutes, not a data router: jsdom's AbortSignal breaks a data router's redirect.
  function App() {
    at = useLocation().pathname;
    return useRoutes(routes);
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    ),
  );
}

describe('a demo project in live mode (owner, 12 Dec 2026)', () => {
  it.each([
    '/p/meranti-yard/planning?artifact=tickets',
    '/p/meranti-yard/design',
    '/p/meranti-yard/design/system',
    '/p/meranti-yard/spec/export',
    '/p/meranti-yard/testing/report',
  ])('%s opens the sample screens', async (path) => {
    await open(path);
    expect(container.querySelector('[data-screen="NOTHERE"]')).toBeNull();
    expect(container.querySelector('[data-screen="NOTFOUND"]')).toBeNull();
    expect(container.querySelector('[data-screen]')).not.toBeNull();
    expect(at).toBe(path.split('?')[0]);
  });

  it.each(['/p/kenari-fleet/frontend', '/p/sagu-field/design', '/p/rawa-warehouse'])(
    '%s opens Meranti Yard, as its card does',
    async (path) => {
      await open(path);
      expect(at).toBe('/p/meranti-yard/design');
      expect(container.querySelector('[data-screen="NOTHERE"]')).toBeNull();
    },
  );

  // S04 (gaps canvas parity, 12 Dec 2026): the add-a-project interview is a demo screen too, so its states
  // (ask, skip, why, cukup, twelve) are reachable on the live site.
  it.each(['/new/interview', '/new/interview?q=4', '/new/interview?q=12'])('%s opens the S04 sample interview', async (path) => {
    await open(path);
    expect(at).toBe('/new/interview');
    expect(container.querySelector('[data-screen="S04"] .gpa-q')).not.toBeNull();
  });

  it('keeps the unknown-page answer for a real project id with no such page', async () => {
    await open('/p/6f1c2d34-0000-4000-8000-000000000000');
    expect(container.querySelector('h1')?.textContent).toBe('This page does not exist');
  });
});
