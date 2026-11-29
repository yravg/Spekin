// @vitest-environment jsdom
// OD-A6: the S34 and S25 screens of a real project: what can be ticked, why something stays behind,
// and which presses reach the server.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleItem, BundleView } from '@spekin/contracts';
import { LiveExportScreen } from '../export/LiveExportScreen';
import type { LiveBundle, LiveBundleState } from './live-bundle';
import { LiveHandoffScreen } from './LiveHandoffScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, accepted_n: number | null, left_out: string | null = null): BundleItem => ({
  id,
  name: id,
  kind: 'frame',
  accepted_n,
  sha256: accepted_n ? 'a'.repeat(64) : null,
  bytes: accepted_n ? 10 : null,
  left_out,
  selected: accepted_n !== null,
});
const view: BundleView = {
  items: [item('index.html', 1, 'Draft newer than the accepted r1, not accepted. Accept it in review first.'), item('new.html', null, 'Draft, never accepted. Accept it in review first.')],
  manifest: {
    manifest_id: 'm-abc',
    spec_rev: 'none',
    framework: 'react',
    artifacts: [{ artifact_id: 'index.html', name: 'frames/index-r1.html', kind: 'frame', revision_n: 1, revision_label: 'r1', sha256: 'a'.repeat(64) }],
    exclusions: [{ artifact_id: 'new.html', name: 'new.html', revision_label: 'draft', state: 'draft', reason: 'Draft, never accepted. Accept it in review first.' }],
    required_inputs: [{ name: 'PRD', status: 'missing', revision: null, label: 'PRD: missing' }],
  },
  files: [{ path: 'GUIDE.md', bytes: 10, sha256: 'b'.repeat(64) }],
  prompt: 'Spekin hand-off m-abc.',
  last_export: null,
};
const empty: BundleView = { items: [item('spec.md', null)], manifest: null, files: [], prompt: null, last_export: null };

function fake(patch: Partial<LiveBundleState>): LiveBundle {
  const state: LiveBundleState = { at: 'ready', view, framework: 'react', selected: null, busy: false, problem: null, notice: null, copied: null, refinalized: null, ...patch };
  return {
    state: () => state,
    subscribe: () => () => {},
    load: vi.fn(async () => {}),
    toggle: vi.fn(async () => {}),
    selectAll: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
    setFramework: vi.fn(async () => {}),
    refinalize: vi.fn(async () => {}),
    download: vi.fn(async () => {}),
    copy: vi.fn(async () => true),
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const draw = (element: React.ReactElement) => act(() => root.render(<MemoryRouter>{element}</MemoryRouter>));
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = (e: Element) => act(async () => (e as HTMLButtonElement).click());

describe('S34 for a real project', () => {
  it('ticks accepted revisions only and says why a draft stays behind', async () => {
    const bundle = fake({});
    await draw(<LiveHandoffScreen projectId="p" bundle={bundle} />);
    expect(bundle.load).toHaveBeenCalled();
    const draft = host.querySelector('[data-item="new.html"]')!;
    expect(draft.getAttribute('aria-disabled')).toBe('true');
    expect(draft.textContent).toContain('Draft, never accepted.');
    await press(draft);
    expect(bundle.toggle).not.toHaveBeenCalled();
    await press(host.querySelector('[data-item="index.html"]')!);
    expect(bundle.toggle).toHaveBeenCalledWith('index.html');
    expect(host.querySelector('[data-manifest]')!.getAttribute('data-manifest')).toBe('m-abc');
    expect(host.querySelector('[data-inputs]')!.textContent).toContain('PRD: missing');
    expect(host.querySelector('[data-stale]')).toBeNull();
    await press(button('Download zip'));
    await press(button('Copy for a coding agent'));
    expect(bundle.download).toHaveBeenCalledOnce();
    expect(bundle.copy).toHaveBeenCalledOnce();
    expect(host.querySelector('.del-toast')!.textContent).toContain('m-abc');
  });

  it('lists the linked files with their sha256, and the links that are not in the zip as words', async () => {
    const used_by = ['index.html'];
    const label = 'https://example.com/<b>x</b>.png (remote address: listed, not fetched)';
    const manifest = {
      ...view.manifest!,
      assets: [{ name: 'frames/img/a.png', source: 'img/a.png', bytes: 3, sha256: 'c'.repeat(64), used_by }],
      unbundled: [{ url: 'https://example.com/<b>x</b>.png', reason: 'remote' as const, label, used_by }],
    };
    await draw(<LiveHandoffScreen projectId="p" bundle={fake({ view: { ...view, manifest } })} />);
    const linked = host.querySelector('[data-linked]')!.textContent;
    for (const word of ['frames/img/a.png', 'index.html', 'c'.repeat(64)]) expect(linked).toContain(word);
    const not = host.querySelector('[data-unbundled]')!;
    expect(not.textContent).toContain(label);
    expect(not.querySelector('a, b b')).toBeNull();
  });

  it('draws no linked-files part for pages without links', async () => {
    await draw(<LiveHandoffScreen projectId="p" bundle={fake({})} />);
    expect(host.querySelector('[data-linked], [data-unbundled]')).toBeNull();
  });

  it('offers Re-finalize when something was accepted after the last export', async () => {
    const bundle = fake({ view: { ...view, last_export: { manifest_id: 'm-old', changed: ['index.html'] } } });
    await draw(<LiveHandoffScreen projectId="p" bundle={bundle} />);
    expect(host.querySelector('[data-stale]')!.textContent).toContain('index.html changed after manifest m-old was exported.');
    await press(button('Re-finalize'));
    expect(bundle.refinalize).toHaveBeenCalledOnce();
  });

  it('keeps Download and Copy off without a manifest', async () => {
    await draw(<LiveHandoffScreen projectId="p" bundle={fake({ view: empty })} />);
    expect(button('Download zip').disabled).toBe(true);
    expect(button('Copy for a coding agent').disabled).toBe(true);
  });
});

describe('S25 for a real project', () => {
  it('says nothing is accepted and keeps Export off', async () => {
    await draw(<LiveExportScreen projectId="p" bundle={fake({ view: empty })} />);
    expect(host.textContent).toContain('Nothing to export yet.');
    expect(button('Export Markdown (zip)').disabled).toBe(true);
    expect(host.querySelector('[data-left-out]')!.textContent).toContain('spec.md Not written yet.');
  });
});
