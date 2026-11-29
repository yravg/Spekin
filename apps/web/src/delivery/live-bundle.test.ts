// OD-A6 S34 and S25: what would leave a real project, read from the engine and the Rust server;
// a person downloads or copies, and nothing but accepted revisions is ever sent for bundling.
import { describe, expect, it } from 'vitest';
import type { BundleItem, BundleView, ExportRequest, HandoffRequest, Manifest, SealHandoffRequest } from '@spekin/contracts';
import { ApiError } from '../data/api';
import type { OdFile } from '../data/od-run';
import { createLiveBundle, sha256Hex, type LiveBundleDeps } from './live-bundle';

const file = (name: string, kind = 'html'): OdFile => ({ name, kind, size: 1, mtime: 1 });
const manifest = (id: string, names: string[]): Manifest => ({
  manifest_id: id,
  spec_rev: 'none',
  framework: 'react',
  artifacts: names.map((n) => ({ artifact_id: n, name: 'frames/' + n, kind: 'frame', revision_n: 1, revision_label: 'r1', sha256: 'a'.repeat(64) })),
  exclusions: [],
  required_inputs: [],
});

async function world(options: { refuse?: ApiError } = {}) {
  const log: unknown[][] = [];
  const disk: Record<string, string> = { 'index.html': 'accepted text', 'new.html': 'never accepted', 'index.take-a-1.html': 'take', 'spec.md': '# Spec', 'DESIGN.md': '# D', 'notes.md': 'x', '.mock/p.html': 'y' };
  const accepted: Record<string, string> = { 'index.html': await sha256Hex('accepted text'), spec: await sha256Hex('# Spec') };
  let n = 1;
  let last: BundleView['last_export'] = null;
  const item = (id: string, name: string, kind: string, selected: string[] | null): BundleItem => ({
    id,
    name,
    kind,
    accepted_n: accepted[id] ? 1 : null,
    sha256: accepted[id] ?? null,
    bytes: accepted[id] ? 1 : null,
    left_out: null,
    selected: !!accepted[id] && (selected === null || selected.includes(id)),
  });
  const view = (kind: 'handoff' | 'export', request: HandoffRequest | ExportRequest): BundleView => {
    const selected = 'selected' in request ? request.selected : null;
    const items = kind === 'handoff' ? [item('index.html', 'index.html', 'frame', selected), item('design', 'DESIGN.md', 'design', selected)] : [item('spec', 'spec.md', 'planning', null)];
    const ticked = items.filter((i) => i.selected).map((i) => i.id);
    return {
      items,
      manifest: ticked.length ? manifest('m-' + n + '-' + ticked.join('+'), ticked) : null,
      files: [],
      prompt: kind === 'handoff' && ticked.length ? 'prompt of m-' + n : null,
      last_export: last,
    };
  };
  const deps: LiveBundleDeps = {
    server: {
      preview: async (kind, _p, request) => {
        log.push(['preview', kind, request]);
        return view(kind, request);
      },
      zip: async (kind, _p, seal) => {
        log.push(['zip', kind, seal]);
        if (options.refuse) throw options.refuse;
        last = { manifest_id: seal.manifest_id, changed: [] };
        return new Blob(['PK']);
      },
      copied: async (_p, seal: SealHandoffRequest) => {
        log.push(['copied', seal]);
        if (options.refuse) throw options.refuse;
        last = { manifest_id: seal.manifest_id, changed: [] };
        return view('handoff', seal.request);
      },
    },
    engine: {
      files: async () => [...Object.keys(disk).map((name) => file(name, name.endsWith('.html') ? 'html' : 'text')), { ...file('frames'), type: 'dir' as const }],
      fileText: async (_p, name) => disk[name]!,
    },
    clipboard: async (text) => void log.push(['clipboard', text]),
    save: (name, blob) => void log.push(['save', name, blob.size]),
  };
  return {
    bundle: (kind: 'handoff' | 'export' = 'handoff') => createLiveBundle('p', kind, deps),
    log,
    accept: () => {
      n += 1;
      last = last && { ...last, changed: ['index.html'] };
    },
    of: (kind: string) => log.filter((l) => l[0] === kind),
  };
}

describe('what leaves a real project', () => {
  it('sha256Hex is the digest the server writes', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('reports as drafts only the engine files that differ from what is accepted', async () => {
    const w = await world();
    const bundle = w.bundle();
    await bundle.load();
    const asked = w.of('preview').at(-1)![2] as HandoffRequest;
    expect(asked).toEqual({ framework: 'react', selected: null, drafts: ['DESIGN.md', 'index.take-a-1.html', 'new.html'] });
    expect(bundle.state()).toMatchObject({ at: 'ready', problem: null });
    expect(bundle.state().view!.manifest!.manifest_id).toBe('m-1-index.html');
  });

  it('the export reports the planning files and DESIGN.md', async () => {
    const w = await world();
    const bundle = w.bundle('export');
    await bundle.load();
    expect(w.of('preview').at(-1)![2]).toEqual({ drafts: ['DESIGN.md'] });
  });

  it('ticks, unticks and changes the framework, previewing each time', async () => {
    const w = await world();
    const bundle = w.bundle();
    await bundle.load();
    await bundle.toggle('index.html');
    expect((w.of('preview').at(-1)![2] as HandoffRequest).selected).toEqual([]);
    expect(bundle.state().view!.manifest).toBeNull();
    await bundle.toggle('index.html');
    await bundle.setFramework('vue');
    expect(w.of('preview').at(-1)![2]).toMatchObject({ framework: 'vue', selected: ['index.html'] });
    await bundle.selectAll();
    expect((w.of('preview').at(-1)![2] as HandoffRequest).selected).toBeNull();
  });

  it('downloads the manifest shown, named after it', async () => {
    const w = await world();
    const bundle = w.bundle();
    await bundle.load();
    await bundle.download();
    expect(w.of('zip')[0]![2]).toMatchObject({ manifest_id: 'm-1-index.html' });
    expect(w.of('save')[0]).toEqual(['save', 'spekin-handoff-m-1-index.html.zip', 2]);
    expect(bundle.state().view!.last_export).toEqual({ manifest_id: 'm-1-index.html', changed: [] });
    expect(bundle.state().notice).toContain('m-1-index.html');
  });

  it('copies the prompt first, then records it', async () => {
    const w = await world();
    const bundle = w.bundle();
    await bundle.load();
    expect(await bundle.copy()).toBe(true);
    const order = w.log.map((l) => l[0]).filter((k) => k !== 'preview');
    expect(order).toEqual(['clipboard', 'copied']);
    expect(w.of('clipboard')[0]![1]).toBe('prompt of m-1');
    expect(bundle.state().copied).toBe('m-1-index.html');
  });

  it('says why a download was refused and reads the project again', async () => {
    const w = await world({ refuse: new ApiError('http', 'what would be bundled changed', { url: 'u', status: 409, code: 'manifest_changed' }) });
    const bundle = w.bundle();
    await bundle.load();
    const before = w.of('preview').length;
    await bundle.download();
    expect(w.of('save')).toEqual([]);
    expect(bundle.state().problem).toBe('what would be bundled changed.');
    expect(w.of('preview').length).toBeGreaterThan(before);
  });

  it('re-finalize ticks every accepted revision again and names the new manifest', async () => {
    const w = await world();
    const bundle = w.bundle();
    await bundle.load();
    await bundle.download();
    w.accept();
    await bundle.load();
    expect(bundle.state().view!.last_export!.changed).toEqual(['index.html']);
    expect(bundle.state().refinalized).toBeNull();
    await bundle.refinalize();
    expect((w.of('preview').at(-1)![2] as HandoffRequest).selected).toBeNull();
    expect(bundle.state().refinalized).toBe('m-2-index.html');
    expect(bundle.state().notice).toContain('m-2-index.html');
  });
});
