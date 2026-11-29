// One live project's reference images (card OD-A5, S28). The browser checks a file's type and size,
// then sends it to the server, which checks the bytes again and hands it to the engine to keep in
// the project folder. This object keeps what was added in this visit and the list the server holds.
// Framework-free: the screens subscribe to it, and uploads go on while the user is elsewhere.
import type { AddReferenceRequest, ListedReference, ReferencesView } from '@spekin/contracts';
import { addReference, ApiError, fetchReferences, removeReference } from '../data/api';
import { OD_BASE } from '../data/od';

/** The same three types the server tells apart by their bytes. */
export const REFERENCE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
/** The limits of docs/DECISIONS.md; the server's answer replaces them. */
const LIMITS = { maxBytes: 10 * 1024 * 1024, maxPerBatch: 30 };
const KEEP_DAYS = 30;

export type Limits = typeof LIMITS;
/** `refused`: it will never be accepted. `failed`: it did not arrive; Retry sends it again. */
export type UploadStatus = 'waiting' | 'uploading' | 'added' | 'refused' | 'failed';

export interface UploadItem {
  key: string;
  name: string;
  bytes: number;
  status: UploadStatus;
  reason: string | null;
  /** An address of the picked file in this browser; null when there is none to show. */
  preview: string | null;
}

export interface ReferencesState {
  at: 'loading' | 'ready' | 'failed';
  failure: string | null;
  /** The references the project holds, oldest first. */
  list: ListedReference[];
  limits: Limits;
  /** How long a reference is kept. */
  keepDays: number;
  /** The path being removed. */
  removing: string | null;
  /** Why the last removal did not happen. */
  removeProblem: string | null;
  /** The files of this visit. */
  items: UploadItem[];
  consent: boolean;
}

export interface LiveReferences {
  state(): ReferencesState;
  subscribe(listener: () => void): () => void;
  /** Reads the list. Every call reads again: references expire. */
  load(): Promise<void>;
  /** A person's confirmed removal of one reference. False when it did not happen. */
  remove(path: string): Promise<boolean>;
  /** One batch: the files picked, dropped or pasted together. Resolves when all were answered. */
  add(files: File[]): Promise<void>;
  retry(key: string): Promise<void>;
  dismiss(key: string): void;
  setConsent(consent: boolean): void;
}

export interface ReferencesServer {
  list(projectId: string): Promise<ReferencesView>;
  add(projectId: string, request: AddReferenceRequest): Promise<ListedReference>;
  remove(projectId: string, path: string): Promise<ReferencesView>;
}

const megabytes = (bytes: number) => (Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1) + ' MB';

/** Why the browser refuses a file, or null. */
export function checkImage(file: File, limits: Limits): string | null {
  if (!REFERENCE_TYPES.includes(file.type)) return file.name + ' is not a PNG, JPEG or WebP image.';
  if (!file.size) return file.name + ' is empty.';
  if (file.size > limits.maxBytes) return file.name + ' is ' + megabytes(file.size) + '; the limit is ' + limits.maxBytes / (1024 * 1024) + ' MB per image.';
  return null;
}

/** Where the engine serves a stored reference. */
export function referenceSrc(projectId: string, path: string): string {
  return OD_BASE + '/api/projects/' + encodeURIComponent(projectId) + '/raw/' + path.split('/').map(encodeURIComponent).join('/');
}

/** A file's bytes in base64, read by the browser. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('the file could not be read'));
    reader.readAsDataURL(file);
  });
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The server said no to this file: sending it again would be refused again. */
const isRefusal = (error: unknown) => error instanceof ApiError && !!error.status && error.status >= 400 && error.status < 500;

export interface ReferencesOptions {
  server: ReferencesServer;
  newId?: () => string;
  encode?: (file: File) => Promise<string>;
}

export function createLiveReferences(projectId: string, { server, newId = () => crypto.randomUUID(), encode = base64Of }: ReferencesOptions): LiveReferences {
  let state: ReferencesState = { at: 'loading', failure: null, list: [], limits: LIMITS, keepDays: KEEP_DAYS, removing: null, removeProblem: null, items: [], consent: true };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<ReferencesState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const update = (key: string, patch: Partial<UploadItem>) => set({ items: state.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) });

  /** What each item still to be sent is: its file and batch. */
  const held = new Map<string, { file: File; batch: string }>();
  let keys = 0;

  const previewOf = (file: File) => (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null);
  const release = (preview: string | null) => {
    if (preview && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(preview);
  };

  async function send(key: string) {
    const job = held.get(key);
    if (!job || !state.items.some((i) => i.key === key)) return;
    update(key, { status: 'uploading', reason: null });
    try {
      const content = await encode(job.file);
      const made = await server.add(projectId, { name: job.file.name, batch: job.batch, consent: true, content });
      held.delete(key);
      changes += 1;
      set({ list: [...state.list.filter((r) => r.path !== made.path), made] });
      update(key, { status: 'added' });
    } catch (error) {
      const final = isRefusal(error);
      if (final) held.delete(key);
      update(key, { status: final ? 'refused' : 'failed', reason: said(error) });
    }
  }
  // One file at a time, whichever batch it came in.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (key: string) => (queue = queue.then(() => send(key)));

  const drawn = (view: ReferencesView) =>
    set({ at: 'ready', failure: null, list: view.references, limits: { maxBytes: view.max_bytes, maxPerBatch: view.max_per_batch }, keepDays: view.keep_days });

  /** Counts adds and removals, so a list read before one of them is read again. */
  let changes = 0;
  let loading: Promise<void> | null = null;
  async function read() {
    try {
      let view: ReferencesView;
      let before: number;
      do {
        before = changes;
        view = await server.list(projectId);
      } while (before !== changes);
      drawn(view);
    } catch (error) {
      set({ at: 'failed', failure: said(error) });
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
      if (!loading) {
        if (state.at === 'failed') set({ at: 'loading', failure: null });
        loading = read().finally(() => {
          loading = null;
        });
      }
      return loading;
    },
    async remove(path) {
      if (state.removing !== null) return false;
      set({ removing: path, removeProblem: null });
      try {
        const view = await server.remove(projectId, path);
        changes += 1;
        drawn(view);
        return true;
      } catch (error) {
        set({ removeProblem: path + ' was not removed: ' + said(error) });
        return false;
      } finally {
        set({ removing: null });
      }
    },
    async add(files) {
      if (!state.consent || !files.length) return;
      const batch = newId();
      let taken = 0;
      const items: UploadItem[] = [];
      const wanted: string[] = [];
      for (const file of files) {
        const key = 'file-' + ++keys;
        let reason = checkImage(file, state.limits);
        if (!reason && taken >= state.limits.maxPerBatch) reason = 'One batch holds at most ' + state.limits.maxPerBatch + ' images.';
        if (!reason) {
          taken += 1;
          held.set(key, { file, batch });
          wanted.push(key);
        }
        items.push({ key, name: file.name, bytes: file.size, status: reason ? 'refused' : 'waiting', reason, preview: reason ? null : previewOf(file) });
      }
      set({ items: [...state.items, ...items] });
      await Promise.all(wanted.map(enqueue));
    },
    async retry(key) {
      if (state.items.find((i) => i.key === key)?.status !== 'failed') return;
      update(key, { status: 'waiting', reason: null });
      await enqueue(key);
    },
    dismiss(key) {
      release(state.items.find((i) => i.key === key)?.preview ?? null);
      held.delete(key);
      set({ items: state.items.filter((i) => i.key !== key) });
    },
    setConsent(consent) {
      set({ consent });
    },
  };
}

// ── The app's own references ──

const server: ReferencesServer = {
  list: (id) => fetchReferences(id),
  add: (id, request) => addReference(id, request),
  remove: (id, path) => removeReference(id, { path }),
};

const kept = new Map<string, LiveReferences>();
/** One per project for as long as the page lives. */
export function liveReferences(projectId: string): LiveReferences {
  let references = kept.get(projectId);
  if (!references) {
    references = createLiveReferences(projectId, { server });
    kept.set(projectId, references);
  }
  return references;
}
