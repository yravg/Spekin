// One live project's style (card OD-A5, S30 and S14). A style run is an ordinary run of the
// project's chat (data/chat.ts) with a style prompt; the agent writes DESIGN.md in the engine's
// project folder. That is a draft. This object reads it, asks the Rust server what state each token
// is in and, only when a person asks, accepts the draft or one token as the next revision.
// Framework-free: the screens subscribe to it, and it follows a run while the user is elsewhere.
import type { AcceptDesignRequest, DesignRequest, DesignView, Revision } from '@spekin/contracts';
import { acceptDesignSystem, reviewDesignSystem } from '../data/api';
import { liveChat, type LiveChat } from '../data/chat';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { changeStylePrompt, DESIGN_FILE, isStylePrompt, learnPrompt } from './style-prompts';

export type StyleEngine = Pick<OdRunClient, 'files' | 'fileText'>;

export interface StyleServer {
  review(projectId: string, request: DesignRequest): Promise<DesignView>;
  accept(projectId: string, request: AcceptDesignRequest): Promise<Revision>;
}

export interface StyleDraft {
  text: string;
  mtime: number;
  size: number;
}

export interface StyleState {
  at: 'loading' | 'ready' | 'failed';
  failure: string | null;
  /** DESIGN.md as it is in the project folder; null when there is none. */
  draft: StyleDraft | null;
  /** What is accepted and each token's state, from the server. */
  view: DesignView | null;
  /** A style run is going. */
  running: boolean;
  /** The draft or the revision could not be read; what was read last stays. */
  readProblem: string | null;
  /** Why the last Accept was refused. */
  problem: string | null;
  /** The token being accepted, `*` for the whole draft. */
  accepting: string | null;
}

export interface LiveStyle {
  state(): StyleState;
  subscribe(listener: () => void): () => void;
  /** Reads the draft and the revision once. A failed read is tried again by the next call. */
  load(): Promise<void>;
  refresh(): Promise<void>;
  /** A run that writes DESIGN.md from these reference files. False when nothing was sent. */
  learn(references: string[]): Promise<boolean>;
  /** A run that changes DESIGN.md as asked. */
  change(request: string, references: string[]): Promise<boolean>;
  /** A person's Accept of the draft shown, or of one token of it. */
  accept(token?: string): Promise<boolean>;
}

/** The accepted text is the draft, or there is no draft to differ from it. */
export const isDraftAccepted = ({ draft, view }: Pick<StyleState, 'draft' | 'view'>) => !!view?.accepted && (!draft || draft.text === view.accepted.content);

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createLiveStyle(projectId: string, { engine, server, chat }: { engine: StyleEngine; server: StyleServer; chat: LiveChat }): LiveStyle {
  let state: StyleState = { at: 'loading', failure: null, draft: null, view: null, running: false, readProblem: null, problem: null, accepting: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<StyleState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** True while a prompt sent from here has not ended. */
  let starting = false;
  const runningNow = () => {
    if (starting) return true;
    const { run, turns } = chat.state();
    // While the run is being recorded the new message is not in the chat yet.
    if (!run || run.phase === 'reserving') return false;
    const asked = [...turns].reverse().find((t) => t.role === 'user');
    return !!asked && isStylePrompt(asked.text);
  };

  async function readDraft(): Promise<StyleDraft | null> {
    const files = await engine.files(projectId);
    const found = files.find((f) => f.name === DESIGN_FILE && f.type !== 'dir' && f.size > 0);
    if (!found) return null;
    const had = state.draft;
    return had && had.mtime === found.mtime && had.size === found.size ? had : { text: await engine.fileText(projectId, DESIGN_FILE), mtime: found.mtime, size: found.size };
  }

  async function readOnce() {
    try {
      const draft = await readDraft();
      const view = await server.review(projectId, { draft: draft?.text ?? null });
      set({ draft, view, readProblem: null });
    } catch (error) {
      set({ readProblem: said(error) });
    }
  }

  // One read at a time, so an older answer never replaces a newer one; a change during a read asks
  // for one more.
  let refreshing: Promise<void> | null = null;
  let again = false;
  function refresh(): Promise<void> {
    again = true;
    refreshing ??= (async () => {
      while (again) {
        again = false;
        await readOnce();
      }
      refreshing = null;
    })();
    return refreshing;
  }

  /** Every step of any run can write the file: the engine's folder is shared. */
  const mark = () => {
    const { run, turns } = chat.state();
    return run ? [run.runId, run.step, turns.at(-1)?.steps.length, runningNow()].join('|') : 'idle';
  };
  let seen = '';
  /** True once the chat has been read: from then on its changes are followed. */
  let following = false;
  chat.subscribe(() => {
    const now = mark();
    if (now === seen) return;
    seen = now;
    if (!following) return;
    set({ running: runningNow() });
    void refresh();
  });

  let loading: Promise<void> | null = null;
  async function read() {
    await chat.load();
    following = true;
    seen = mark();
    set({ running: runningNow() });
    await refresh();
    if (state.view) set({ at: 'ready', failure: null });
    else {
      loading = null;
      set({ at: 'failed', failure: state.readProblem ?? 'nothing was read' });
    }
  }

  async function run(prompt: string, attachments: string[]) {
    if (starting || chat.state().run) return false;
    starting = true;
    set({ running: true, problem: null });
    let sent = false;
    try {
      sent = await chat.send(prompt, { attachments });
    } finally {
      starting = false;
      set({ running: runningNow() });
      await refresh();
    }
    return sent;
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
        loading = read();
      }
      return loading;
    },
    refresh,
    learn: (references) => (references.length ? run(learnPrompt(references), references) : Promise.resolve(false)),
    change: (request, references) => run(changeStylePrompt(request, references), references),
    async accept(token) {
      const { draft, view } = state;
      if (!draft || !view || state.running || state.accepting !== null || chat.state().run) return false;
      set({ accepting: token ?? '*', problem: null });
      try {
        await server.accept(projectId, { base: view.accepted?.n ?? 0, draft: draft.text, token: token ?? null });
        return true;
      } catch (error) {
        set({ problem: said(error) });
        return false;
      } finally {
        await refresh();
        set({ accepting: null });
      }
    },
  };
}

// ── The app's own styles ──

const server: StyleServer = {
  review: (id, request) => reviewDesignSystem(id, request),
  accept: (id, request) => acceptDesignSystem(id, request),
};

const kept = new Map<string, LiveStyle>();
/** One per project for as long as the page lives, beside its chat. */
export function liveStyle(projectId: string): LiveStyle {
  let style = kept.get(projectId);
  if (!style) {
    style = createLiveStyle(projectId, { engine: odRunClient, server, chat: liveChat(projectId) });
    kept.set(projectId, style);
  }
  return style;
}
