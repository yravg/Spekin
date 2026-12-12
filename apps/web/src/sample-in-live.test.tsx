// @vitest-environment jsdom
// OD-A8: a sample project id typed in live mode says the project is not on this computer. It never
// shows the sample.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SAMPLE_WORDS = /Meranti|Variance|Rina|Kenari|Inc\. 2|r14/;

let routes: typeof import('./routes').routes;
let container: HTMLDivElement;
let root: Root;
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
  await act(async () => root.render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />));
}

describe('a sample project id in live mode (OD-A8)', () => {
  it.each([
    '/p/meranti-yard',
    '/p/meranti-yard/planning',
    '/p/meranti-yard/planning?artifact=tickets',
    '/p/meranti-yard/design',
    '/p/meranti-yard/design/system',
    '/p/meranti-yard/spec/export',
    '/p/meranti-yard/spec/records?type=adrs',
    '/p/meranti-yard/testing/report',
    '/p/meranti-yard/usage',
    '/p/meranti-yard/no/such/page',
    '/p/kenari-fleet/frontend',
    '/p/sagu-field/design',
    '/p/lontar-notices/planning',
  ])('%s is not a project on this computer', async (path) => {
    await open(path);
    expect(container.querySelector('h1')?.textContent).toBe('Not a project on this computer');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/');
    expect(container.textContent).not.toMatch(SAMPLE_WORDS);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('keeps the unknown-page answer for a real project id with no such page', async () => {
    await open('/p/6f1c2d34-0000-4000-8000-000000000000');
    expect(container.querySelector('h1')?.textContent).toBe('This page does not exist');
  });
});
