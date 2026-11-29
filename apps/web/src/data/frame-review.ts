// Reviewing a page of a real project (S33, card OD-A4): its drafts are the engine's versions, its
// accepted revisions are the Rust server's. Only a person's press reaches accept, reject or revert,
// and nothing is decided while a run is going. Framework-free; sample mode never calls it.
import type { AcceptFrameRequest, FramesView, RejectFrameRequest, RevertFrameRequest, Revision } from '@spekin/contracts';
import { acceptFrame, fetchFrames, rejectFrame, revertFrame } from './api';
import { liveChat, type LiveChat } from './chat';
import { odRunClient, type OdFileVersion, type OdRunClient } from './od-run';

export interface FrameReviewDeps {
  server: {
    frames(projectId: string): Promise<FramesView>;
    accept(projectId: string, request: AcceptFrameRequest): Promise<Revision>;
    reject(projectId: string, request: RejectFrameRequest): Promise<FramesView>;
    revert(projectId: string, request: RevertFrameRequest): Promise<Revision>;
  };
  engine: Pick<OdRunClient, 'fileVersions' | 'versionText' | 'writeFile' | 'keepFileVersion'>;
  chat: Pick<LiveChat, 'state' | 'refresh'>;
}

export interface FrameReviewState {
  at: 'loading' | 'ready' | 'failed';
  view: FramesView;
  busy: boolean;
  problem: string | null;
  notice: string | null;
}

export interface FrameReview {
  state(): FrameReviewState;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  /** The current accepted revision of a page. */
  accepted(path: string): Revision | null;
  drafts(path: string): Promise<OdFileVersion[]>;
  draftText(path: string, versionId: string): Promise<string>;
  /** Makes the page as shown the next accepted revision. */
  accept(path: string, content: string): Promise<boolean>;
  /** Records that a draft was turned down. No revision, no file change. */
  reject(path: string, draft: number): Promise<boolean>;
  /** A new revision holding an older one again, and that page back on disk. */
  revert(path: string, to: number): Promise<boolean>;
}

const said = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(text) ? text : text + '.';
};

export function createFrameReview(projectId: string, { server, engine, chat }: FrameReviewDeps): FrameReview {
  let state: FrameReviewState = { at: 'loading', view: { frames: [], log: [] }, busy: false, problem: null, notice: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<FrameReviewState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const accepted = (path: string) => state.view.frames.find((f) => f.path === path)?.revisions.at(-1) ?? null;
  const read = async () => set({ at: 'ready', view: await server.frames(projectId) });

  async function decide(work: () => Promise<string>): Promise<boolean> {
    if (state.busy || chat.state().run) return false;
    set({ busy: true, problem: null, notice: null });
    try {
      // The decision is made against what the server holds now, as the person saw it.
      if (state.at !== 'ready') await read();
      set({ notice: await work() });
      return true;
    } catch (error) {
      set({ problem: said(error) });
      await read().catch(() => {});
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
    async load() {
      try {
        await read();
      } catch (error) {
        set({ at: 'failed', problem: said(error) });
      }
    },
    accepted,
    drafts: (path) => engine.fileVersions(projectId, path),
    draftText: (path, id) => engine.versionText(projectId, path, id),
    accept: (path, content) =>
      decide(async () => {
        const next = await server.accept(projectId, { path, base: accepted(path)?.n ?? 0, content });
        await read();
        return path + ' is accepted as r' + next.n + '.';
      }),
    reject: (path, draft) =>
      decide(async () => {
        set({ view: await server.reject(projectId, { path, base: accepted(path)?.n ?? 0, draft }) });
        return 'Draft r' + draft + ' of ' + path + ' was rejected. No revision was made.';
      }),
    revert: (path, to) =>
      decide(async () => {
        const next = await server.revert(projectId, { path, base: accepted(path)?.n ?? 0, to });
        await read();
        try {
          await engine.writeFile(projectId, path, next.content);
          await engine.keepFileVersion(projectId, path);
        } catch (error) {
          throw new Error('r' + next.n + ' is accepted, but the page on disk was not updated: ' + said(error));
        }
        await chat.refresh();
        return path + ' is back to the text of r' + to + ', accepted as r' + next.n + '.';
      }),
  };
}

const reviews = new Map<string, FrameReview>();
export function frameReview(projectId: string, chat: LiveChat = liveChat(projectId)): FrameReview {
  let review = reviews.get(projectId);
  if (!review) {
    review = createFrameReview(projectId, {
      server: {
        frames: (id) => fetchFrames(id),
        accept: (id, request) => acceptFrame(id, request),
        reject: (id, request) => rejectFrame(id, request),
        revert: (id, request) => revertFrame(id, request),
      },
      engine: odRunClient,
      chat,
    });
    reviews.set(projectId, review);
  }
  return review;
}
