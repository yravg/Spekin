// @vitest-environment jsdom
// S64 Codebase organiser (Item 75): the five states, read-only scan, per-row selection, the clean-tree
// gate, the detected gate in the plan footer, exclude-and-re-plan, and the shell's Organise tab.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganiseApplyRequest, OrganiseJob, OrganiseScan } from '@spekin/contracts';
import { sampleLinkedProject } from '../data/linked-project';
import { LinkedProjectScreen } from '../linked/LinkedProjectScreen';
import { OrganiseView } from './OrganiseView';
import { sampleOrganise, type OrganiseSource } from './organise-source';
import { SAMPLE_APPLYING, SAMPLE_BLOCKED, SAMPLE_CLEAN, SAMPLE_DONE, SAMPLE_PLAN } from './organise-sample';
import { applyBlocker, failSummary, moveToExclude, selectionLine, testCounts } from './organise-text';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const $ = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const $$ = (sel: string) => [...container.querySelectorAll(sel)] as HTMLElement[];
const button = (label: string) => $$('button').find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const state = () => $('[data-organise-state]')?.getAttribute('data-organise-state');

function fake(scan: OrganiseScan, jobs: OrganiseJob[] = []) {
  const calls: { apply: OrganiseApplyRequest[]; scan: number; cancel: number } = { apply: [], scan: 0, cancel: 0 };
  let i = -1;
  const source: OrganiseSource = {
    scan: async () => {
      calls.scan += 1;
      return clone(scan);
    },
    apply: async (_id, req) => {
      calls.apply.push(req);
      i = 0;
      return clone(jobs[0]!);
    },
    status: async () => (i < 0 ? null : clone(jobs[Math.min(++i, jobs.length - 1)]!)),
    cancel: async () => {
      calls.cancel += 1;
      return clone(SAMPLE_BLOCKED);
    },
    diff: async (_id, commit) => ({ commit, text: 'diff --git a/x b/x', truncated: false }),
    revert: async () => ({ ok: true, code: 0, output: '' }),
  };
  return { source, calls };
}

async function draw(source: OrganiseSource, extra: { onPush?: () => void; onOpenFiles?: () => void } = {}) {
  await act(async () =>
    root.render(
      <div className="sp-work">
        <OrganiseView
          linkId="meranti-site"
          name="Meranti site"
          path="/Users/you/Developer/meranti-site"
          source={source}
          onOpenFiles={extra.onOpenFiles ?? (() => undefined)}
          onPush={extra.onPush ?? (() => undefined)}
          onReadiness={() => undefined}
        />
      </div>,
    ),
  );
  await settle();
}

describe('organiser text rules', () => {
  it('reads test counts from vitest, jest, node --test and cargo output', () => {
    expect(testCounts('      Tests  42 passed (42)')).toEqual({ passed: 42, failed: 0, total: 42 });
    expect(testCounts('Tests: 1 failed, 41 passed (42 total)')).toEqual({ passed: 41, failed: 1, total: 42 });
    expect(testCounts('Tests:       2 failed, 8 passed, 10 total')).toEqual({ passed: 8, failed: 2, total: 10 });
    expect(testCounts('# tests 3\n# pass 3\n# fail 0')).toEqual({ passed: 3, failed: 0, total: 3 });
    expect(testCounts('ℹ tests 2\nℹ pass 1\nℹ fail 1')).toEqual({ passed: 1, failed: 1, total: 2 });
    expect(testCounts('test result: ok. 23 passed; 0 failed\ntest result: ok. 5 passed; 1 failed')).toEqual({ passed: 28, failed: 1, total: 29 });
    expect(testCounts('nothing here')).toBeNull();
  });

  it('says why Approve is off: dirty tree, no repo, no gate, nothing selected', () => {
    expect(applyBlocker(SAMPLE_PLAN, 4)).toBeNull();
    expect(applyBlocker({ ...SAMPLE_PLAN, git: { ...SAMPLE_PLAN.git, clean: false, dirty: 2 } }, 4)).toMatch(/^Commit or stash changes first: 2 uncommitted changes/);
    expect(applyBlocker({ ...SAMPLE_PLAN, git: { ...SAMPLE_PLAN.git, repo: false } }, 4)).toMatch(/Not a git repository/);
    expect(applyBlocker({ ...SAMPLE_PLAN, gate: { commands: [], sources: [] } }, 4)).toMatch(/No test or build command/);
    expect(applyBlocker(SAMPLE_PLAN, 0)).toBe('Select at least one move.');
  });

  it('summarises a failure and picks the move to exclude', () => {
    expect(failSummary(SAMPLE_BLOCKED)).toBe('1 test failed · aborted');
    expect(failSummary({ ...SAMPLE_BLOCKED, step: 2, failed: 'git add failed', output: '' })).toBe('git add failed · aborted');
    const all = new Set(SAMPLE_PLAN.moves.map((m) => m.from));
    expect(moveToExclude(SAMPLE_BLOCKED, SAMPLE_PLAN, all)).toBe('src/table-utils.ts');
    expect(moveToExclude({ ...SAMPLE_BLOCKED, suspect: '' }, SAMPLE_PLAN, all)).toBe('src/helper.ts');
    expect(selectionLine(SAMPLE_PLAN, all)).toBe('4 of 4 selected · 15 import paths · working tree clean');
  });
});

describe('S64 OrganiseView', () => {
  it('plan: read-only scan, gate in the footer, per-row selection sends only the checked moves', async () => {
    const { source, calls } = fake(SAMPLE_PLAN, [SAMPLE_APPLYING, SAMPLE_DONE]);
    await draw(source);
    expect(state()).toBe('plan');
    expect(calls.apply).toHaveLength(0);
    expect($('.org-plan-ft')?.textContent).toContain('gate npm test && npm run build');
    expect($$('.org-tbl-row')).toHaveLength(4);
    const helper = $$('.org-chk').find((c) => c.getAttribute('aria-label')?.includes('src/helper.ts'))!;
    await act(async () => helper.click());
    expect(helper.getAttribute('aria-checked')).toBe('false');
    expect($('.org-plan-hd span')?.textContent).toBe('3 of 4 selected · 9 import paths · working tree clean');
    expect(button('Approve & apply plan (3 moves)')).toBeTruthy();
    await act(async () => button('Approve & apply plan (3 moves)')!.click());
    await settle();
    expect(calls.apply).toHaveLength(1);
    expect(calls.apply[0]!.base).toBe('9a3c12e');
    expect(calls.apply[0]!.moves.map((m) => m.from)).toEqual(['src/Table.tsx', 'src/table-utils.ts', 'tests/app.test.ts']);
    expect(state()).toBe('applying');
  });

  it('plan: a dirty tree keeps Approve off and says commit or stash first', async () => {
    const dirty = { ...clone(SAMPLE_PLAN), git: { ...SAMPLE_PLAN.git, clean: false, dirty: 3 } };
    const { source, calls } = fake(dirty);
    await draw(source);
    expect(button('Approve & apply plan (4 moves)')!.disabled).toBe(true);
    expect($('.sp-banner.warn')?.textContent).toContain('Commit or stash changes first: 3 uncommitted changes');
    expect($('.org-plan-hd span')?.textContent).toContain('3 uncommitted changes');
    await act(async () => button('Approve & apply plan (4 moves)')!.click());
    expect(calls.apply).toHaveLength(0);
  });

  it('applying -> done: polls the run, shows proof, and Push only opens the S59 confirm', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onPush = vi.fn();
    const { source } = fake(SAMPLE_PLAN, [SAMPLE_APPLYING, SAMPLE_DONE]);
    await draw(source, { onPush });
    await act(async () => button('Approve & apply plan (4 moves)')!.click());
    await settle();
    expect(state()).toBe('applying');
    expect($('.org-step.run')?.textContent).toContain('2. Update imports');
    expect($('.org-log pre')?.textContent).toContain('git mv src/Table.tsx');
    await act(async () => void vi.advanceTimersByTime(800));
    await settle();
    expect(state()).toBe('done');
    expect($$('.org-metric b').map((b) => b.textContent)).toEqual(['62 → 94', '4 moves', '42 / 42 pass', 'c4e81f2']);
    expect($$('.org-metric em')[2]?.textContent).toBe('vitest 3.1 s · build clean');
    await act(async () => button('Push to origin (confirm)…')!.click());
    expect(onPush).toHaveBeenCalledTimes(1);
    await act(async () => button('View commit diff')!.click());
    await settle();
    expect($('[role="dialog"][aria-label="Commit diff"] pre')?.textContent).toContain('diff --git');
  });

  it('blocked: rollback banner, failing output, Exclude failing move unchecks the suspect and re-plans', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { source, calls } = fake(SAMPLE_PLAN, [SAMPLE_APPLYING, SAMPLE_BLOCKED]);
    await draw(source);
    await act(async () => button('Approve & apply plan (4 moves)')!.click());
    await settle();
    await act(async () => void vi.advanceTimersByTime(800));
    await settle();
    expect(state()).toBe('blocked');
    expect($('.sp-banner.bad')?.textContent).toContain('Tests failed after moving files — rolled back automatically.');
    expect($('.org-step.fail p')?.textContent).toBe('1 test failed · aborted');
    expect($('pre.fail')?.textContent).toContain('[rollback] git reset --hard 9a3c12e');
    const scansBefore = calls.scan;
    await act(async () => button('Exclude failing move & re-plan')!.click());
    await settle();
    expect(state()).toBe('plan');
    expect(calls.scan).toBe(scansBefore + 1);
    const tu = $$('.org-chk').find((c) => c.getAttribute('aria-label')?.includes('src/table-utils.ts'))!;
    expect(tu.getAttribute('aria-checked')).toBe('false');
    expect($('.org-plan-hd span')?.textContent).toBe('3 of 4 selected · 12 import paths · working tree clean');
  });

  it('cancel during applying asks the server to roll back', async () => {
    const { source, calls } = fake(SAMPLE_PLAN, [SAMPLE_APPLYING]);
    await draw(source);
    await act(async () => button('Approve & apply plan (4 moves)')!.click());
    await settle();
    await act(async () => button('Cancel & rollback')!.click());
    await settle();
    expect(calls.cancel).toBe(1);
    expect(state()).toBe('blocked');
  });

  it('clean: no invented moves, tiles, Open Files explorer', async () => {
    const onOpenFiles = vi.fn();
    const { source } = fake(SAMPLE_CLEAN);
    await draw(source, { onOpenFiles });
    expect(state()).toBe('clean');
    expect($('.org-clean h1')?.textContent).toBe('Codebase structure is enterprise-clean');
    expect($$('.org-clean-tile em').map((e) => e.textContent)).toEqual(['0 shallow pass-through wrappers', '0 cross-feature cycle leaks', '100% of feature modules covered']);
    expect($$('.org-tbl-row')).toHaveLength(0);
    await act(async () => button('Open Files explorer')!.click());
    expect(onOpenFiles).toHaveBeenCalled();
  });

  it('sample source: ?sim switches reach every state', async () => {
    let sim: string | null = 'organise-clean';
    const s = sampleOrganise(() => sim);
    expect((await s.scan('x')).moves).toHaveLength(0);
    sim = 'organise-hold';
    await s.apply('x', { base: '9a3c12e', moves: [{ from: 'a', to: 'b' }] });
    expect((await s.status('x'))?.state).toBe('running');
    sim = 'organise-fail';
    vi.useFakeTimers({ now: Date.now() + 10_000 });
    expect((await s.status('x'))?.state).toBe('failed');
    await expect(s.apply('x', { base: '9a3c12e', moves: [] })).rejects.toThrow();
  });
});

describe('the shared stage layout hosts the Organise tab (S64)', () => {
  it('?tab=organise shows S64, the organiser rules rail box and the organiser inspector', async () => {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/l/meranti-site?stage=frontend&tab=organise']}>
          <Routes>
            <Route path="/l/:link" element={<LinkedProjectScreen source={sampleLinkedProject()} />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await settle();
    await settle();
    expect($('.sp-app')?.getAttribute('data-screen')).toBe('S64');
    const tab = $$('.sp-tab').find((t) => t.textContent?.includes('Organise'))!;
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect($('.sp-chat .lp-rhead b')?.textContent).toBe('Organiser rules');
    expect($('.sp-insp .sp-ih b')?.textContent).toBe('Organiser audit');
    expect($('.spk-branch')?.textContent).toBe('main · clean · 0 ahead');
    expect($('.sp-tabs .pill')?.textContent).toBe('Plan ready · read-only');
    // The stage tab switches back to the stage screen of the shared layout (04 Frontend = S68).
    await act(async () => $$('.sp-tab')[0]!.click());
    await settle();
    expect($('.sp-app')?.getAttribute('data-screen')).toBe('S68');
  });
});
