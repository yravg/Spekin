// What would leave a real project (S34 hand-off, S25 export; card OD-A6). The Rust server decides
// what is bundled, from accepted revisions only; this reads the engine's files to say which of them
// are drafts, and passes a person's Download or Copy on. Framework-free; sample mode never calls it.
import type { BundleView, ExportRequest, HandoffFramework, HandoffRequest, SealExportRequest, SealHandoffRequest } from '@spekin/contracts';
import { downloadBundle, previewBundle, recordHandoffCopy, type BundleKind } from '../data/api';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { isTakePath } from '../data/takes';

export type { BundleKind };

/** The files an export is made of. */
const EXPORT_FILES = ['interview.md', 'decisions.md', 'pitch.md', 'spec.md', 'DESIGN.md'];
const DESIGN_FILE = 'DESIGN.md';

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface LiveBundleDeps {
  server: {
    preview(kind: BundleKind, projectId: string, request: HandoffRequest | ExportRequest): Promise<BundleView>;
    zip(kind: BundleKind, projectId: string, seal: SealHandoffRequest | SealExportRequest): Promise<Blob>;
    copied(projectId: string, seal: SealHandoffRequest): Promise<BundleView>;
  };
  engine: Pick<OdRunClient, 'files' | 'fileText'>;
  clipboard(text: string): Promise<void>;
  save(name: string, blob: Blob): void;
}

export interface LiveBundleState {
  at: 'loading' | 'ready' | 'failed';
  view: BundleView | null;
  framework: HandoffFramework;
  /** The ticked ids; null means every accepted one. */
  selected: string[] | null;
  busy: boolean;
  problem: string | null;
  notice: string | null;
  /** The manifest id whose prompt was copied last. */
  copied: string | null;
  /** The manifest id the person re-finalized into. */
  refinalized: string | null;
}

export interface LiveBundle {
  state(): LiveBundleState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  toggle(id: string): Promise<void>;
  selectAll(): Promise<void>;
  clear(): Promise<void>;
  setFramework(framework: HandoffFramework): Promise<void>;
  /** A new manifest from every accepted revision as it is now. */
  refinalize(): Promise<void>;
  download(): Promise<void>;
  copy(): Promise<boolean>;
}

const said = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(text) ? text : text + '.';
};

export function createLiveBundle(projectId: string, kind: BundleKind, { server, engine, clipboard, save }: LiveBundleDeps): LiveBundle {
  let state: LiveBundleState = { at: 'loading', view: null, framework: 'react', selected: null, busy: false, problem: null, notice: null, copied: null, refinalized: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<LiveBundleState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const request = (drafts: string[], selected = state.selected): HandoffRequest | ExportRequest =>
    kind === 'handoff' ? { framework: state.framework, selected, drafts } : { drafts };

  /** The engine files whose text is not the accepted one the server holds. */
  async function drafts(): Promise<string[]> {
    const [held, files] = await Promise.all([server.preview(kind, projectId, request([], null)), engine.files(projectId)]);
    const accepted = new Map(held.items.flatMap((i) => (i.sha256 ? [[i.name, i.sha256] as const] : [])));
    const wanted = files
      .filter((f) => f.type !== 'dir' && !f.name.split('/').some((part) => part.startsWith('.')))
      .filter((f) => (kind === 'export' ? EXPORT_FILES.includes(f.name) : f.kind === 'html' || f.name === DESIGN_FILE));
    const differs = await Promise.all(
      wanted.map(async (f) => {
        if (isTakePath(f.name)) return f.name;
        const sha = accepted.get(f.name);
        return sha && sha === (await sha256Hex(await engine.fileText(projectId, f.name))) ? null : f.name;
      }),
    );
    return differs.filter((name): name is string => name !== null).sort();
  }

  // Only the newest read may draw.
  let reading = 0;
  let seen: string[] = [];
  async function read(fresh: boolean): Promise<void> {
    const mine = ++reading;
    try {
      const now = fresh ? await drafts() : seen;
      const view = await server.preview(kind, projectId, request(now));
      if (mine !== reading) return;
      seen = now;
      set({ at: 'ready', view });
    } catch (error) {
      if (mine === reading) set({ at: state.view ? 'ready' : 'failed', problem: said(error) });
    }
  }

  const choose = (patch: Partial<LiveBundleState>) => {
    set({ ...patch, problem: null, notice: null });
    return read(false);
  };
  const ticked = () => state.view?.items.filter((i) => i.selected).map((i) => i.id) ?? [];

  /** A person's Download or Copy of the manifest on screen. */
  async function send(work: (id: string, request: HandoffRequest | ExportRequest) => Promise<void>): Promise<boolean> {
    const id = state.view?.manifest?.manifest_id;
    if (!id || state.busy) return false;
    set({ busy: true, problem: null, notice: null });
    try {
      await work(id, request(seen));
      return true;
    } catch (error) {
      set({ problem: said(error) });
      await read(true);
      return false;
    } finally {
      set({ busy: false });
    }
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load() {
      set({ problem: null, notice: null });
      return read(true);
    },
    toggle(id) {
      const now = ticked();
      return choose({ selected: now.includes(id) ? now.filter((t) => t !== id) : [...now, id] });
    },
    selectAll: () => choose({ selected: null }),
    clear: () => choose({ selected: [] }),
    setFramework: (framework) => choose({ framework }),
    async refinalize() {
      const old = state.view?.last_export?.manifest_id;
      set({ selected: null, problem: null, notice: null });
      await read(true);
      const made = state.view?.manifest?.manifest_id;
      if (made) set({ refinalized: made, notice: 'New manifest ' + made + ' from accepted revisions only.' + (old ? ' ' + old + ' stays as it was exported.' : '') });
    },
    async download() {
      await send(async (id, asked) => {
        const seal = { request: asked, manifest_id: id } as SealHandoffRequest | SealExportRequest;
        save('spekin-' + kind + '-' + id + '.zip', await server.zip(kind, projectId, seal));
        await read(false);
        set({ notice: 'Downloaded the zip of manifest ' + id + '.' });
      });
    },
    copy() {
      const prompt = state.view?.prompt;
      return send(async (id, asked) => {
        if (!prompt) throw new Error('There is nothing to copy');
        // First, while the press still allows writing to the clipboard.
        await clipboard(prompt);
        const view = await server.copied(projectId, { request: asked as HandoffRequest, manifest_id: id });
        set({ view, copied: id });
      });
    },
  };
}

/** Hands a file to the browser's downloads. */
function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // After the click has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const bundles = new Map<string, LiveBundle>();
export function liveBundle(projectId: string, kind: BundleKind): LiveBundle {
  const key = kind + ':' + projectId;
  let bundle = bundles.get(key);
  if (!bundle) {
    bundle = createLiveBundle(projectId, kind, {
      server: {
        preview: (k, id, request) => previewBundle(k, id, request),
        zip: (k, id, seal) => downloadBundle(k, id, seal),
        copied: (id, seal) => recordHandoffCopy(id, seal),
      },
      engine: odRunClient,
      clipboard: (text) => navigator.clipboard.writeText(text),
      save: saveFile,
    });
    bundles.set(key, bundle);
  }
  return bundle;
}
