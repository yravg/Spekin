// Item 94 (S73-S75, approved 14 Dec 2026): what people leave on a real project's design frames:
// comment threads (S75), NEW / PARTIAL marks and notes (S74) and Before / After pairs (S73). The
// rules and the files are the Rust server's (/api/projects/{id}/frames/…); this keeps the last
// answer for the board and the Preview. Framework-free; sample mode never calls it.
import type {
  Anchor,
  FramePair,
  Mark,
  MarkKind,
  MarkPatch,
  PairSide,
  ReviewView,
  Thread,
} from '@spekin/contracts';
import { ApiError, projectUrl } from './api';

export type { Anchor, FramePair, Mark, MarkKind, PairSide, ReviewView, Thread };

export interface NotesServer {
  call<T>(projectId: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest: string, body?: unknown): Promise<T>;
}

/** One call to the frames review API; a refusal comes back as an ApiError with the server's words. */
export const notesServer: NotesServer = {
  async call<T>(projectId: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest: string, body?: unknown): Promise<T> {
    const url = projectUrl(projectId) + '/frames/' + rest;
    const headers: Record<string, string> = { accept: 'application/json' };
    if (method !== 'GET') headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(url, { method, headers, ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) });
    } catch (cause) {
      throw new ApiError('network', 'cannot reach the API at ' + url, { url, cause });
    }
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const said = parsed && typeof parsed === 'object' ? (parsed as { code?: unknown; message?: unknown }) : {};
      const message = typeof said.message === 'string' ? said.message : 'the API answered ' + response.status;
      throw new ApiError('http', message, { url, status: response.status, ...(typeof said.code === 'string' ? { code: said.code } : {}) });
    }
    return parsed as T;
  },
};

export interface NotesState {
  at: 'loading' | 'ready' | 'failed';
  view: ReviewView;
  busy: boolean;
  problem: string | null;
  notice: string | null;
}

export interface FrameNotes {
  state(): NotesState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  /** Reads the list again every few seconds while the page is in view, so other people's pins and threads appear without a reload. Returns the stop. */
  watch(everyMs?: number): () => void;
  newThread(path: string, revision: number, anchor: Anchor, body: string): Promise<Thread | null>;
  reply(id: string, body: string): Promise<boolean>;
  resolve(id: string): Promise<boolean>;
  reopen(id: string): Promise<boolean>;
  place(id: string, revision: number, anchor: Anchor): Promise<boolean>;
  /** Records the ask and gives back the change request to send to the Design chat (F712). */
  ask(id: string): Promise<string | null>;
  /** The agent's answer to an ask, linked back to the thread. */
  answer(id: string, body: string): Promise<boolean>;
  newMark(req: { path: string; revision: number; kind: MarkKind; feature: string | null; label: string; note: string; anchor: Anchor }): Promise<Mark | null>;
  patchMark(id: string, patch: Partial<MarkPatch>): Promise<boolean>;
  deleteMark(id: string): Promise<boolean>;
  /** After a new revision: which marks found their element (F707). Every mark of the frame is named. */
  carry(path: string, revision: number, found: string[], lost: string[]): Promise<boolean>;
  pair(after: string, before: PairSide, labels: { before: string; after: string }): Promise<boolean>;
  unpair(id: string): Promise<boolean>;
}

/** How often an open Design board reads the notes again (the same visible-only poll as the sign-in check). */
export const WATCH_MS = 5000;
const EMPTY: ReviewView = { pairs: [], suggested: [], marks: [], threads: [] };
/** Only lists are kept from an answer: an older server or a stand-in never breaks the board. */
function shaped(v: unknown): ReviewView {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const list = <T,>(x: unknown) => (Array.isArray(x) ? (x as T[]) : []);
  return { pairs: list(o.pairs), suggested: list(o.suggested), marks: list(o.marks), threads: list(o.threads) };
}
const said = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(text) ? text : text + '.';
};

export function createFrameNotes(projectId: string, server: NotesServer = notesServer): FrameNotes {
  let state: NotesState = { at: 'loading', view: EMPTY, busy: false, problem: null, notice: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<NotesState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const read = async () => {
    const view = shaped(await server.call<unknown>(projectId, 'GET', 'review'));
    // An answer that holds nothing new keeps the same state, so nothing redraws.
    if (state.at === 'ready' && JSON.stringify(view) === JSON.stringify(state.view)) return;
    set({ at: 'ready', view });
  };
  let watchers = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function write<T>(work: () => Promise<T>, notice: string | null = null): Promise<T | null> {
    set({ busy: true, problem: null, notice: null });
    try {
      const done = await work();
      await read();
      set({ busy: false, notice });
      return done;
    } catch (error) {
      set({ busy: false, problem: said(error) });
      await read().catch(() => {});
      return null;
    }
  }
  const thread = (id: string, verb: string, body?: unknown) => server.call<Thread>(projectId, 'POST', 'threads/' + encodeURIComponent(id) + '/' + verb, body ?? {});
  const ok = (v: unknown) => v !== null;

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      try {
        await read();
      } catch (error) {
        set({ at: 'failed', problem: said(error) });
      }
    },
    watch(everyMs = WATCH_MS) {
      watchers++;
      if (!timer) {
        timer = setInterval(() => {
          if (state.busy || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
          read().catch(() => {});
        }, everyMs);
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        watchers--;
        if (!watchers && timer) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    newThread: (path, revision, anchor, body) => write(() => server.call<Thread>(projectId, 'POST', 'threads', { path, revision, anchor, body })),
    reply: async (id, body) => ok(await write(() => thread(id, 'replies', { body }))),
    resolve: async (id) => ok(await write(() => thread(id, 'resolve'))),
    reopen: async (id) => ok(await write(() => thread(id, 'reopen'))),
    place: async (id, revision, anchor) => ok(await write(() => thread(id, 'place', { revision, anchor }))),
    ask: async (id) => {
      const asked = await write(() => server.call<{ thread: Thread; request: string }>(projectId, 'POST', 'threads/' + encodeURIComponent(id) + '/ask', {}));
      return asked ? asked.request : null;
    },
    answer: async (id, body) => ok(await write(() => thread(id, 'answer', { body: body.slice(0, 4000) }))),
    newMark: (req) => write(() => server.call<Mark>(projectId, 'POST', 'marks', req)),
    patchMark: async (id, patch) => ok(await write(() => server.call<Mark>(projectId, 'PATCH', 'marks/' + encodeURIComponent(id), patch))),
    deleteMark: async (id) => ok(await write(() => server.call<Mark>(projectId, 'DELETE', 'marks/' + encodeURIComponent(id)))),
    carry: async (path, revision, found, lost) =>
      ok(
        await write(
          () => server.call(projectId, 'POST', 'marks/carry', { path, revision, found, lost }),
          lost.length
            ? found.length + ' of ' + (found.length + lost.length) + ' marks found their element on r' + revision + '. ' + lost.length + ' lost it; they stay listed until you place or delete them.'
            : null,
        ),
      ),
    pair: async (after, before, labels) => ok(await write(() => server.call(projectId, 'POST', 'pairs', { after, before, labels }))),
    unpair: async (id) => ok(await write(() => server.call(projectId, 'DELETE', 'pairs/' + encodeURIComponent(id)))),
  };
}

const kept = new Map<string, FrameNotes>();
export function frameNotes(projectId: string): FrameNotes {
  let notes = kept.get(projectId);
  if (!notes) {
    notes = createFrameNotes(projectId);
    kept.set(projectId, notes);
  }
  return notes;
}

// ---------- pure helpers the board, Preview and phone share ----------

export const openThreads = (threads: Thread[], path: string) => threads.filter((t) => t.path === path && t.status === 'open');

/** True when the selector still finds an element in the page as written (read without running it). */
export function finds(source: string, selector: string | null): boolean {
  if (!selector) return true;
  try {
    return new DOMParser().parseFromString(source, 'text/html').querySelector(selector) !== null;
  } catch {
    return false;
  }
}

/** F707: the marks of a frame that need carrying to its current revision, split by whether their element is still there. */
export function carryPlan(marks: Mark[], path: string, revision: number, source: string): { found: string[]; lost: string[] } | null {
  const mine = marks.filter((m) => m.path === path);
  if (!mine.length || mine.every((m) => m.revision === revision || m.lost_on === revision)) return null;
  const found: string[] = [];
  const lost: string[] = [];
  for (const m of mine) {
    if (m.lost_on !== null && m.lost_on !== undefined && m.revision !== revision) lost.push(m.id);
    else if (m.revision === revision || finds(source, m.anchor.selector)) found.push(m.id);
    else lost.push(m.id);
  }
  return { found, lost };
}

/** F702: how a pair stands now: its After side moved on, or its Before side is gone. */
export function pairHealth(pair: FramePair, accepted: Record<string, { n: number } | undefined>, files: Set<string>): { moved: number | null; gone: boolean } {
  const now = accepted[pair.after]?.n ?? 0;
  return { moved: now > pair.after_rev_at_pair ? now : null, gone: !files.has(pair.before.path) };
}

/** Who wrote, as people read it: "owner" is the person at this computer. */
export const who = (by: string) => (by === 'owner' ? 'Owner' : by === 'agent' ? 'Agent' : by.split('@')[0] ?? by);

let access: Promise<boolean> | null = null;
/** Rule 6: a "samples" person only reads. The gate says who this is; with no gate, everyone writes. */
export function writeAccess(): Promise<boolean> {
  access ??= fetch('/__spekin/me', { cache: 'no-store' })
    .then(async (r) => {
      if (!r.ok) return true;
      const me = (await r.json()) as { signedIn?: boolean; scope?: string };
      return !(me.signedIn && me.scope === 'samples');
    })
    .catch(() => true);
  return access;
}
