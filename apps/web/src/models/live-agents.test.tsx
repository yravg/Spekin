// @vitest-environment jsdom
// S36 Local CLI in live mode (card OD-A1): the agents are the ones the engine detects.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataSourceProvider } from '../data/provider';
import { sampleSource, type DataSource } from '../data/source';
import { ModelsUsageWorkArea } from './ModelsUsageWorkArea';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const live: DataSource = { ...sampleSource, mode: 'api' };
const AGENTS = [
  { id: 'amr', name: 'AMR', bin: 'vela', available: false },
  { id: 'codex', name: 'Codex CLI', bin: 'codex', available: false },
  { id: 'claude', name: 'Claude Code', bin: 'claude', available: true, authStatus: 'ok', version: '2.1.332 (Claude Code)', path: '/opt/bin/claude' },
  { id: 'cursor-agent', name: 'Cursor Agent', bin: 'cursor-agent', available: true, authStatus: 'missing', version: '2026.11', path: '/opt/bin/cursor-agent' },
  { id: 'byok-opencode', name: 'BYOK OpenCode', bin: 'opencode-cli', available: true },
];

let engine: 'up' | 'down' = 'up';
const fetched = vi.fn(async (url: string) => {
  if (engine === 'down') return new Response('', { status: 500 });
  const body = /\/agents(\?fresh=1)?$/.test(url) ? { agents: AGENTS } : { ok: true, version: '0.27.3' };
  return new Response(JSON.stringify(body), { status: 200 });
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  engine = 'up';
  fetched.mockClear();
  vi.stubGlobal('fetch', fetched);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function draw(source: DataSource) {
  await act(async () => {
    root.render(
      <DataSourceProvider source={source}>
        <ModelsUsageWorkArea section="models" moment="calm" initialSource="cli" onSection={() => {}} onExit={() => {}} />
      </DataSourceProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const rows = () => [...container.querySelectorAll('[data-agent]')].map((r) => [r.getAttribute('data-agent'), r.getAttribute('data-found'), r.textContent]);
const text = () => container.textContent ?? '';

describe('S36 Local CLI in live mode (OD-A1)', () => {
  it('lists the detected agents, found ones first, with version and sign-in state, never the install path', async () => {
    await draw(live);
    expect(rows().map(([id, found]) => [id, found])).toEqual([
      ['claude', 'yes'],
      ['cursor-agent', 'yes'],
      ['codex', 'no'],
    ]);
    const [claude, cursor, codex] = rows().map((r) => r[2]);
    expect(claude).toContain('2.1.332 (Claude Code)');
    expect(claude).toContain('Signed in');
    // Audit F-24: no install path on the page.
    expect(text()).not.toContain('/opt/bin');
    expect(cursor).toContain('Needs a sign-in');
    expect(codex).toContain('Not found on this computer');
    expect(text()).toContain('2 of 3 found');
    expect(text()).toContain('0.27.3');
  });

  it('shows no sample connector, run settings or usage figures', async () => {
    await draw(live);
    for (const sample of ['Spekin Connector', 'Paired', 'Run settings', 'separate work copy', 'reported by the agent']) expect(text()).not.toContain(sample);
    expect(text()).toContain('No local runs recorded yet');
  });

  it('says plainly when the engine is down, and Scan again reads it once it is back', async () => {
    engine = 'down';
    await draw(live);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('The engine is not answering');
    expect(rows()).toEqual([]);
    expect(text()).not.toContain('found on this computer');

    engine = 'up';
    const again = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Scan again')!;
    expect(again.getAttribute('data-does')).toBeTruthy();
    await act(async () => {
      again.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(rows().length).toBe(3);
    // Scan again skips the server's short cache (audit F-12).
    expect(fetched.mock.calls.some(([url]) => String(url).endsWith('/api/agents?fresh=1'))).toBe(true);
  });

  it('sample mode keeps the drawn board and never calls the engine', async () => {
    await draw(sampleSource);
    expect(text()).toContain('Spekin Connector');
    expect(container.querySelector('[data-agent]')).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });
});
