// One live project's planning artifacts (card OD-A7, ADR 0009). A planning run is an ordinary run of
// the project's chat (data/chat.ts) with a planning prompt; the agent writes four Markdown files in
// the engine's project folder. Those are drafts. This object reads them, tells the Rust server what
// is there (it keeps the stage bar) and, only when a person asks, accepts one as its next revision.
// Framework-free: the screens subscribe to it, and it follows a run while the user is elsewhere.
import type { AcceptArtifactRequest, AcceptedArtifact, PlanningArtifact, PlanningReport, PlanningView, Revision, Stage } from '@spekin/contracts';
import { acceptArtifact, fetchPlanning, reportPlanning } from '../data/api';
import { liveChat, type LiveChat } from '../data/chat';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { isPlanningPrompt } from './live-prompts';

/** In screen order: S04, S05, S06, S07. */
export const ARTIFACTS: { id: PlanningArtifact; file: string; name: string; screen: string }[] = [
  { id: 'interview', file: 'interview.md', name: 'Interview', screen: 'S04' },
  { id: 'decisions', file: 'decisions.md', name: 'Decision log', screen: 'S05' },
  { id: 'pitch', file: 'pitch.md', name: 'Pitch', screen: 'S06' },
  { id: 'spec', file: 'spec.md', name: 'Spec', screen: 'S07' },
];

export type PlanningEngine = Pick<OdRunClient, 'files' | 'fileText'>;

export interface PlanningServer {
  view(projectId: string): Promise<PlanningView>;
  report(projectId: string, report: PlanningReport): Promise<PlanningView>;
  accept(projectId: string, artifact: PlanningArtifact, request: AcceptArtifactRequest): Promise<Revision>;
}

export interface PlanningDraft {
  text: string;
  mtime: number;
  size: number;
}

/** `changed`: the draft is no longer the accepted text. */
export type DraftState = 'missing' | 'draft' | 'accepted' | 'changed';

export interface PlanningState {
  at: 'loading' | 'ready' | 'failed';
  failure: string | null;
  drafts: Partial<Record<PlanningArtifact, PlanningDraft>>;
  accepted: Partial<Record<PlanningArtifact, AcceptedArtifact>>;
  /** The stages the server keeps; null until it has answered. */
  stages: Stage[] | null;
  /** A planning run is going. */
  running: boolean;
  /** The drafts or revisions could not be read; what was read last stays. */
  readProblem: string | null;
  /** Why the last Accept was refused. */
  problem: string | null;
  accepting: PlanningArtifact | null;
  /** Interview answers the user changed and has not sent yet, by question id. */
  edits: Record<string, string>;
}

export interface LivePlanning {
  state(): PlanningState;
  subscribe(listener: () => void): () => void;
  /** Reads the revisions and drafts once. A failed read is tried again by the next call.
   * After the first successful load, later calls re-fetch stages/drafts (so Accept updates the stage bar without a full reload). */
  load(): Promise<void>;
  /** Re-fetch drafts and stages without reloading the chat. Safe to call after Accept. */
  refresh(): Promise<void>;
  /** Runs a planning prompt in the project's chat. False when nothing was sent. */
  start(prompt: string, options?: { clearEdits?: boolean }): Promise<boolean>;
  /** A person's Accept of the draft shown. */
  accept(artifact: PlanningArtifact): Promise<boolean>;
  setAnswer(id: string, value: string, proposed: string): void;
}

export function draftState(state: Pick<PlanningState, 'drafts' | 'accepted'>, artifact: PlanningArtifact): DraftState {
  const draft = state.drafts[artifact];
  const accepted = state.accepted[artifact];
  if (!accepted) return draft ? 'draft' : 'missing';
  return !draft || draft.text === accepted.content ? 'accepted' : 'changed';
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const byArtifact = (list: AcceptedArtifact[]) => Object.fromEntries(list.map((a) => [a.artifact, a])) as PlanningState['accepted'];

export function createLivePlanning(projectId: string, { engine, server, chat }: { engine: PlanningEngine; server: PlanningServer; chat: LiveChat }): LivePlanning {
  let state: PlanningState = { at: 'loading', failure: null, drafts: {}, accepted: {}, stages: null, running: false, readProblem: null, problem: null, accepting: null, edits: {} };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PlanningState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** True while a prompt sent from here has not ended. */
  let starting = false;
  const runningNow = () => {
    if (starting) return true;
    const { run, turns } = chat.state();
    // While credits are reserved the new message is not in the chat yet: the last one is older.
    if (!run || run.phase === 'reserving') return false;
    const asked = [...turns].reverse().find((t) => t.role === 'user');
    return !!asked && isPlanningPrompt(asked.text);
  };

  async function readDrafts() {
    const files = await engine.files(projectId);
    const drafts: PlanningState['drafts'] = {};
    for (const { id, file } of ARTIFACTS) {
      const found = files.find((f) => f.name === file && f.type !== 'dir' && f.size > 0);
      if (!found) continue;
      const had = state.drafts[id];
      drafts[id] = had && had.mtime === found.mtime && had.size === found.size ? had : { text: await engine.fileText(projectId, file), mtime: found.mtime, size: found.size };
    }
    return drafts;
  }

  async function readOnce() {
    try {
      const drafts = await readDrafts();
      set({ drafts });
      const view = await server.report(projectId, { running: state.running, drafts: ARTIFACTS.filter((a) => drafts[a.id]).map((a) => a.id) });
      set({ stages: view.stages, accepted: byArtifact(view.accepted), readProblem: null });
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

  /**
   * What of the chat can change a file or the stage: every step of a planning run, and for any other
   * run only that it started or ended.
   */
  const mark = () => {
    const { run, turns } = chat.state();
    if (!runningNow()) return run ? 'run' : 'idle';
    return ['planning', run?.runId, run?.step, turns.at(-1)?.steps.length].join('|');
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
    try {
      const view = await server.view(projectId);
      set({ stages: view.stages, accepted: byArtifact(view.accepted) });
      await chat.load();
      following = true;
      seen = mark();
      set({ running: runningNow() });
      await refresh();
      set({ at: 'ready', failure: null });
    } catch (error) {
      loading = null;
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
      // After the first successful load, callers (Accept PRD/Spec, onStagesChanged) need a real
      // re-fetch. Returning the memoized success promise left the stage bar stuck on "Not started".
      if (state.at === 'ready') return refresh();
      if (!loading) {
        if (state.at === 'failed') set({ at: 'loading', failure: null });
        loading = read();
      }
      return loading;
    },
    refresh,
    async start(prompt, options = {}) {
      if (starting || chat.state().run) return false;
      starting = true;
      set({ running: true, problem: null });
      void refresh();
      let sent = false;
      try {
        sent = await chat.send(prompt);
        const { problem, turns } = chat.state();
        // An update that did not finish keeps the answers, to send them again.
        if (sent && options.clearEdits && !problem && turns.at(-1)?.status !== 'canceled') set({ edits: {} });
      } finally {
        starting = false;
        set({ running: runningNow() });
        await refresh();
      }
      return sent;
    },
    async accept(artifact) {
      const draft = state.drafts[artifact];
      if (!draft || state.running || state.accepting || chat.state().run) return false;
      set({ accepting: artifact, problem: null });
      try {
        const revision = await server.accept(projectId, artifact, { base: state.accepted[artifact]?.n ?? 0, content: draft.text });
        set({ accepted: { ...state.accepted, [artifact]: { artifact, ...revision } } });
        return true;
      } catch (error) {
        set({ problem: said(error) });
        return false;
      } finally {
        await refresh();
        set({ accepting: null });
      }
    },
    setAnswer(id, value, proposed) {
      const edits = { ...state.edits };
      if (value === proposed) delete edits[id];
      else edits[id] = value;
      set({ edits });
    },
  };
}

// ── The app's own planning ──

const server: PlanningServer = {
  view: (id) => fetchPlanning(id),
  report: (id, report) => reportPlanning(id, report),
  accept: (id, artifact, request) => acceptArtifact(id, artifact, request),
};

const kept = new Map<string, LivePlanning>();
/** One per project for as long as the page lives, beside its chat. */
export function livePlanning(projectId: string): LivePlanning {
  let planning = kept.get(projectId);
  if (!planning) {
    planning = createLivePlanning(projectId, { engine: odRunClient, server, chat: liveChat(projectId) });
    kept.set(projectId, planning);
  }
  return planning;
}
