// OD-A4 S33: compare two revisions of a page; a person accepts, rejects or reverts.
import { describe, expect, it } from 'vitest';
import type { FramesView, Revision } from '@spekin/contracts';
import { ApiError } from './api';
import type { ChatState } from './chat';
import { createFrameReview, type FrameReviewDeps } from './frame-review';

const decided = (action: 'accept' | 'reject' | 'revert', reason: string, seq = 1) =>
  ({ seq, actor: 'local', action, target_id: 'frame:index.html', revision: null, reason, at: 1, prev_hash: '', hash: '' }) as unknown as FramesView['log'][number];

function world(options: { refuse?: ApiError; writeFails?: boolean } = {}) {
  const log: unknown[][] = [];
  let history: Revision[] = [];
  const view = (): FramesView => ({ frames: history.length ? [{ path: 'index.html', revisions: history }] : [], log: [decided('accept', 'x')] });
  const next = (content: string) => {
    const r = { n: history.length + 1, content };
    history = [...history, r];
    return r;
  };
  let running = false;
  const deps: FrameReviewDeps = {
    server: {
      frames: async () => view(),
      accept: async (_p, req) => {
        log.push(['accept', req]);
        if (options.refuse) throw options.refuse;
        return next(req.content);
      },
      reject: async (_p, req) => {
        log.push(['reject', req]);
        return view();
      },
      revert: async (_p, req) => {
        log.push(['revert', req]);
        return next(history.find((r) => r.n === req.to)!.content);
      },
    },
    engine: {
      fileVersions: async () => [{ id: 'v-1', version: 1 }],
      versionText: async () => 'draft one',
      writeFile: async (_p, name, content) => {
        if (options.writeFails) throw new Error('disk full');
        log.push(['write', name, content]);
      },
      keepFileVersion: async () => 9,
    },
    chat: { state: () => ({ run: running ? {} : null }) as ChatState, refresh: async () => void log.push(['refresh']) },
  };
  return { review: createFrameReview('p', deps), log, setRunning: () => (running = true) };
}

describe('reviewing a frame', () => {
  it('accepts the page as shown against the accepted revision the person saw', async () => {
    const w = world();
    await w.review.load();
    expect(await w.review.accept('index.html', 'one')).toBe(true);
    expect(await w.review.accept('index.html', 'two')).toBe(true);
    expect(w.log.filter((l) => l[0] === 'accept').map((l) => l[1])).toEqual([
      { path: 'index.html', base: 0, content: 'one' },
      { path: 'index.html', base: 1, content: 'two' },
    ]);
    expect(w.review.accepted('index.html')?.n).toBe(2);
  });

  it('rejecting names the draft and writes no file', async () => {
    const w = world();
    await w.review.load();
    await w.review.reject('index.html', 3);
    expect(w.log).toEqual([['reject', { path: 'index.html', base: 0, draft: 3 }]]);
    expect(w.review.state().notice).toBe('Draft r3 of index.html was rejected. No revision was made.');
  });

  it('reverting makes a new revision and puts that page back on disk', async () => {
    const w = world();
    await w.review.load();
    await w.review.accept('index.html', 'one');
    await w.review.accept('index.html', 'two');
    expect(await w.review.revert('index.html', 1)).toBe(true);
    expect(w.log.slice(-3)).toEqual([['revert', { path: 'index.html', base: 2, to: 1 }], ['write', 'index.html', 'one'], ['refresh']]);
    expect(w.review.accepted('index.html')).toEqual({ n: 3, content: 'one' });
    expect(w.review.state().notice).toBe('index.html is back to the text of r1, accepted as r3.');
  });

  it('says when the revision was made but the page on disk was not updated', async () => {
    const w = world({ writeFails: true });
    await w.review.load();
    await w.review.accept('index.html', 'one');
    await w.review.accept('index.html', 'two');
    await w.review.revert('index.html', 1);
    expect(w.review.state().problem).toBe('r3 is accepted, but the page on disk was not updated: disk full.');
  });

  it('says why a decision was refused and decides nothing while a run is going', async () => {
    const w = world({ refuse: new ApiError('http', 'this page is already accepted as r1', { url: 'u', status: 409, code: 'already_accepted' }) });
    await w.review.load();
    expect(await w.review.accept('index.html', 'one')).toBe(false);
    expect(w.review.state().problem).toContain('already accepted');
    w.setRunning();
    expect(await w.review.accept('index.html', 'two')).toBe(false);
    expect(await w.review.reject('index.html', 1)).toBe(false);
    expect(await w.review.revert('index.html', 1)).toBe(false);
    expect(w.log.filter((l) => l[0] === 'accept')).toHaveLength(1);
  });

  it('lists the drafts the engine keeps and reads one', async () => {
    const w = world();
    expect(await w.review.drafts('index.html')).toEqual([{ id: 'v-1', version: 1 }]);
    expect(await w.review.draftText('index.html', 'v-1')).toBe('draft one');
  });
});
