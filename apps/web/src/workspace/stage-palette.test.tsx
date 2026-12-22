// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../routes';
import { memoryReader } from '../stage-layout/stage-data';
import { CommandPalette, AppFrame } from './Palette';
import { wins } from './win-store';
import { buildStageJumpTargets, extractSpecRequirements, publishStagePalette } from './stage-palette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

let container: HTMLDivElement;
let root: Root;
let at = '';

beforeEach(() => {
  store.clear();
  wins.reset();
  publishStagePalette(null);
});

afterEach(async () => {
  publishStagePalette(null);
  if (root) {
    await act(async () => root.unmount());
  }
  if (container) container.remove();
});

async function mountApp(path: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  function Where() {
    const l = useLocation();
    at = l.pathname + l.search;
    return null;
  }
  function App() {
    return (
      <>
        <Where />
        {useRoutes([{ element: <AppFrame />, children: routes }])}
      </>
    );
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    ),
  );
}

const pal = () => document.querySelector('[role="dialog"][aria-label="Command palette"]');
const input = () => pal()?.querySelector('input') as HTMLInputElement;

async function key(k: string, mods: KeyboardEventInit = {}) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}

async function typeQuery(text: string) {
  await act(async () => {
    const el = input();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function pressInInput(k: string, mods: KeyboardEventInit = {}) {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
}

describe('extractSpecRequirements', () => {
  it('extracts deduplicated R-IDs across heading levels and separators', () => {
    const md = [
      '# Specification',
      '## R-01: Court booking grid',
      'Details here.',
      '### R-WF-11 — Stage and artifact routing in URL',
      '## R-01: Duplicate heading ignored',
      '#### R-20 - Owner CSV export',
    ].join('\n');
    expect(extractSpecRequirements(md)).toEqual([
      { id: 'R-01', title: 'Court booking grid' },
      { id: 'R-WF-11', title: 'Stage and artifact routing in URL' },
      { id: 'R-20', title: 'Owner CSV export' },
    ]);
  });
});

describe('stage-wide Cmd/Ctrl+K jump palette', () => {
  it('jumps directly to stages 01-08, Living Vision S90, tickets, requirements and files inside a project', async () => {
    await mountApp('/p/meranti-yard/design');
    await key('k', { metaKey: true });
    expect(pal()).not.toBeNull();

    // Scope tabs appear inside a project
    const tabs = [...pal()!.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toContain('Stages');
    expect(tabs).toContain('Artifacts');
    expect(tabs).toContain('Files');

    // Tab key cycles to Stages scope and filters to the 8 stages
    await pressInInput('Tab');
    const stageOptions = [...pal()!.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
    expect(stageOptions).toHaveLength(8);
    expect(stageOptions[0]).toContain('01 Planning');
    expect(stageOptions[7]).toContain('08 Deployment');

    // Jump to 08 Deployment
    await typeQuery('08 Deployment');
    await pressInInput('Enter');
    expect(pal()).toBeNull();
    expect(at).toBe('/p/meranti-yard/deploy');

    // Re-open on 08 Deployment and jump to Living Vision Hub (S90)
    await key('k', { ctrlKey: true });
    await typeQuery('Living Vision Hub');
    await pressInInput('Enter');
    expect(at).toContain('/p/meranti-yard/vision');
  });

  it('builds linked-folder (/l/:link) jumps across stages, Organise, boards, files and parsed R-IDs', async () => {
    const fakeView = {
      id: 'padelkita',
      name: 'PadelKita',
      path: '/workspace/PadelKita',
      present: true,
      currentStage: 'spec',
      git: { branch: 'main', dirty: 0, ahead: 0, behind: 0, upstream: 'origin/main' },
      stages: [
        { id: 'planning', name: '01 Planning', files: ['docs/plan.md'], summary: '' },
        { id: 'spec', name: '02 Specification', files: ['docs/PRD.md'], summary: '' },
        { id: 'design', name: '03 Design', files: ['docs/design/S01-booking.dc.html'], summary: '' },
        { id: 'frontend', name: '04 Frontend', files: ['src/BookingGrid.tsx'], summary: '' },
        { id: 'backend', name: '05 Backend', files: [], summary: '' },
        { id: 'integration', name: '06 Integration', files: [], summary: '' },
        { id: 'testing', name: '07 Testing', files: [], summary: '' },
        { id: 'deploy', name: '08 Deployment', files: [], summary: '' },
      ],
      tasks: [{ path: 'docs/plan.md', items: [{ text: 'Wire QRIS webhook check', done: false }] }],
      site: { status: 'up', overridden: false, responseMs: 42, url: 'https://padelkita.example', checked: 1 },
      lastPush: null,
      releases: [],
    };
    const targets = buildStageJumpTargets({
      projectId: null,
      linkId: 'padelkita',
      live: true,
      snapshot: {
        kind: 'linked',
        stage: 'spec',
        stageName: '02 Specification',
        view: fakeView,
        reader: memoryReader(() => '## R-04: Instant QRIS court settlement\n'),
      },
      parsedReqs: [{ id: 'R-04', title: 'Instant QRIS court settlement' }],
      specFilePath: 'docs/PRD.md',
    });

    expect(targets.find((t) => t.entry.id === 'stg:l:padelkita:deploy')?.to).toBe('/l/padelkita?stage=deploy');
    expect(targets.find((t) => t.entry.id === 'art:l:padelkita:organise')?.to).toBe('/l/padelkita?stage=spec&tab=organise');
    expect(targets.find((t) => t.entry.id === 'req:l:padelkita:R-04')?.to).toBe(
      '/l/padelkita?stage=spec&file=' + encodeURIComponent('docs/PRD.md'),
    );
    expect(targets.find((t) => t.entry.id === 'brd:l:padelkita:docs/design/S01-booking.dc.html')?.to).toBe(
      '/l/padelkita?stage=design&board=' + encodeURIComponent('docs/design/S01-booking.dc.html'),
    );
    expect(targets.find((t) => t.entry.id === 'fil:l:padelkita:src/BookingGrid.tsx')?.to).toBe(
      '/l/padelkita?stage=frontend&file=' + encodeURIComponent('src/BookingGrid.tsx'),
    );
  });

  it('parses R-IDs asynchronously from StageLayout reader when CommandPalette opens on a linked project', async () => {
    publishStagePalette({
      kind: 'linked',
      stage: 'spec',
      stageName: '02 Specification',
      view: {
        id: 'padelkita',
        name: 'PadelKita',
        path: '/workspace/PadelKita',
        present: true,
        currentStage: 'spec',
        git: null,
        stages: [
          { id: 'planning', name: '01 Planning', files: [], summary: '' },
          { id: 'spec', name: '02 Specification', files: ['docs/PRD.md'], summary: '' },
          { id: 'design', name: '03 Design', files: [], summary: '' },
          { id: 'frontend', name: '04 Frontend', files: [], summary: '' },
          { id: 'backend', name: '05 Backend', files: [], summary: '' },
          { id: 'integration', name: '06 Integration', files: [], summary: '' },
          { id: 'testing', name: '07 Testing', files: [], summary: '' },
          { id: 'deploy', name: '08 Deployment', files: [], summary: '' },
        ],
        tasks: [],
        site: { status: 'not_set', overridden: false, responseMs: 0, url: '', checked: 0 },
        lastPush: null,
        releases: [],
      },
      reader: memoryReader(() => '# PRD\n## R-12: Double-elimination tournament bracket\n'),
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/l/padelkita?stage=spec']}>
          <CommandPalette live={false} current="/l/padelkita" search="?stage=spec" onClose={() => undefined} />
        </MemoryRouter>,
      );
      await Promise.resolve(); await Promise.resolve();
    });
    await typeQuery('R-12');
    const opt = pal()?.querySelector('[role="option"]') ?? null;
    expect(opt?.textContent).toContain('R-12');
    expect(opt?.textContent).toContain('Double-elimination tournament bracket');
  });

  it('jumps via keyword shortcuts to lazy-loaded Enterprise sub-tabs (S81-S84) and Living Vision (S90)', async () => {
    await mountApp('/p/meranti-yard/planning');
    await key('k', { metaKey: true });

    // Keyword search without typing "S84": "SPK1 offline license" -> /settings/billing?tab=license
    await typeQuery('SPK1 license key');
    const opt = pal()?.querySelector('[role="option"]') ?? null;
    expect(opt?.textContent).toContain('SPK1 offline license engine');
    await act(async () => {
      (opt as HTMLElement).click();
    });
    // Wait for React.lazy EnterpriseBillingLegalScreen chunk to resolve
    for (let i = 0; i < 15; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      if (container.querySelector('[data-screen="S84"] [role="tab"]')) break;
    }
    expect(at).toBe('/settings/billing?tab=license');
    expect(container.querySelector('[data-screen="S84"]')).not.toBeNull();
    const activeLicenseTab = [...container.querySelectorAll('[role="tab"]')].find(
      (t) => t.getAttribute('aria-selected') === 'true',
    );
    expect(activeLicenseTab?.textContent).toContain('SPK1 license key');

    // Jump directly to S83 Baseline freeze tab via keyword
    await key('k', { metaKey: true });
    await typeQuery('Baseline freeze lock');
    const freezeOpt = pal()?.querySelector('[role="option"]') ?? null;
    expect(freezeOpt?.textContent).toContain('Baseline freeze lock');
    await act(async () => {
      (freezeOpt as HTMLElement).click();
    });
    for (let i = 0; i < 15; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      if (container.querySelector('[data-screen="S83"] [role="tab"]')) break;
    }
    expect(at).toBe('/settings/enterprise?tab=freeze');
    const activeFreezeTab = [...container.querySelectorAll('[role="tab"]')].find(
      (t) => t.getAttribute('aria-selected') === 'true',
    );
    expect(activeFreezeTab?.textContent).toContain('Baseline freeze');
  });
});
