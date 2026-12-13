// @vitest-environment jsdom
// S77 (13 Dec 2026, item 92 follow-up): a samples-only person's Home shows the seven demo cards and nothing of
// anyone's real work: no real project name or count, no composer, New project, Link a folder or card menu.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScopeContext } from './auth/scope';
import { apiSource, sampleSource } from './data/source';
import { DataSourceProvider } from './data/provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A real project the server would list for a full person; the samples Home must never ask for it or show it.
const REAL = { id: '0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b', name: 'Hatch POS rollout' };
const fetched = vi.fn(async (url: string) =>
  String(url).startsWith('/api/projects')
    ? new Response(JSON.stringify([{ id: REAL.id, project: { name: REAL.name } }]), { status: 200 })
    : new Response('{}', { status: 500 }),
);
let routes: typeof import('./routes').routes;
let container: HTMLDivElement;
let root: Root;
let at = '';

beforeAll(async () => {
  vi.stubEnv('VITE_SPK_DATA', 'api');
  vi.stubGlobal('fetch', fetched);
  ({ routes } = await import('./routes'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function open(path: string, scope: 'full' | 'samples', api = false) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  function App() {
    at = useLocation().pathname;
    return useRoutes(routes);
  }
  await act(async () =>
    root.render(
      <ScopeContext.Provider value={scope}>
        <DataSourceProvider source={api ? apiSource : sampleSource}>
          <MemoryRouter initialEntries={[path]}>
            <App />
          </MemoryRouter>
        </DataSourceProvider>
      </ScopeContext.Provider>,
    ),
  );
}
const names = () => [...container.querySelectorAll('[data-demos] .int-card .int-cn')].map((b) => b.firstChild?.textContent);

describe('S77 samples-only Home', () => {
  it('lists exactly the seven demo projects and nothing real', async () => {
    fetched.mockClear();
    await open('/', 'samples');
    expect(container.querySelector('[data-screen="S77"]')).not.toBeNull();
    expect(container.querySelector('[data-screen="S27"]')).toBeNull();
    expect(names()).toEqual(['Meranti Yard', 'Kenari Fleet', 'Bakau Permits', 'Pelita Clinic', 'Rawa Warehouse', 'Tembaga Quote', 'Sagu Field Notes']);
    expect(container.querySelectorAll('.int-card')).toHaveLength(7);
    expect(container.textContent).not.toContain(REAL.name);
    // It reads nothing from the server: no list of real projects is even asked for.
    expect(fetched.mock.calls.filter(([u]) => String(u).startsWith('/api'))).toEqual([]);
  });

  it('has no New project, Link a folder, composer, Projects count, Recent list or card menu', async () => {
    await open('/', 'samples');
    const text = container.textContent ?? '';
    for (const word of ['New project', 'Link a folder', 'Recent', 'Projects', 'Recently deleted']) expect(text).not.toContain(word);
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelector('[aria-label^="Actions for"]')).toBeNull();
    expect(container.querySelectorAll('.int-nav')).toHaveLength(1);
  });

  it.each([
    [1, 'kenari-fleet'],
    [6, 'sagu-field'],
  ])('card %i opens /p/%s/design', async (i, id) => {
    await open('/', 'samples');
    await act(async () => (container.querySelectorAll('[data-demos] .int-card .int-cn')[i] as HTMLButtonElement).click());
    expect(at).toBe('/p/' + id + '/design');
  });

  it('keeps S27 for a full person', async () => {
    await open('/', 'full');
    expect(container.querySelector('[data-screen="S27"]')).not.toBeNull();
    expect(container.querySelector('[data-screen="S77"]')).toBeNull();
  });
});

describe('the Specification stage for a samples-only person', () => {
  it('draws the sample skills library and never asks for the owner library', async () => {
    fetched.mockClear();
    await open('/p/kenari-fleet/spec', 'samples', true);
    expect(container.querySelector('[data-screen="S40"]')).not.toBeNull();
    expect(container.textContent).toContain('Kenari fleet words');
    expect(fetched.mock.calls.filter(([u]) => String(u).startsWith('/api/skills'))).toEqual([]);
  });
});

describe('Models and usage for a samples-only person', () => {
  // Read through the API source, as the tailnet preview does: the owner-only GET /api/models answers 403 to them.
  const modelCalls = () => fetched.mock.calls.filter(([u]) => String(u).startsWith('/api/models'));

  it('draws the sample model registry and never asks for the owner registry', async () => {
    fetched.mockClear();
    await open('/p/kenari-fleet/usage?section=models', 'samples', true);
    expect(container.querySelector('[data-screen="S36"]')).not.toBeNull();
    expect(modelCalls()).toEqual([]);
  });

  it('still reads the registry for a full person', async () => {
    fetched.mockClear();
    await open('/p/kenari-fleet/usage?section=models', 'full', true);
    expect(container.querySelector('[data-screen="S36"]')).not.toBeNull();
    expect(modelCalls().length).toBeGreaterThan(0);
  });
});
