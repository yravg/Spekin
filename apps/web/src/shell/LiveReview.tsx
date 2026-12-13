import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChatFrame } from '../data/chat';
import { diffLines, foldDiff } from '../data/diff';
import type { FrameReview } from '../data/frame-review';
import type { OdFileVersion } from '../data/od-run';
import { Pill } from '../ui/Pill';
import { SANDBOX } from './live-frame';

// S33 for a real project (card OD-A4): two revisions of one page side by side with the lines that
// changed, and the person's decision. Drafts are the engine's versions of the file; accepted
// revisions are the Rust server's. Nothing is decided by a model or while a run goes on.

const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** The folder of a preview address, so a revision's own relative files load. */
export const folder = (src: string) => src.split('?')[0]!.replace(/[^/]*$/, '');

/** The width a frame page is laid out at before it is scaled into its side (audit F-14). */
export const PAGE_WIDTH = 1280;
const PAGE_HEIGHT = 800;

/** A page drawn at desktop width and scaled to fit its side, so nothing is cut (audit F-14). */
function FitFrame({ title, srcDoc }: { title: string; srcDoc: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.1, Math.min(1, el.clientWidth / PAGE_WIDTH)));
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="ap-live-fit" style={{ height: Math.round(PAGE_HEIGHT * scale) }} data-scale={scale.toFixed(3)}>
      <iframe title={title} sandbox={SANDBOX} srcDoc={srcDoc} style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT, transform: 'scale(' + scale + ')' }} />
    </div>
  );
}

export function withBase(html: string, base: string): string {
  const tag = '<base href="' + attribute(base) + '">';
  const head = /<head(\s[^>]*)?>/i.exec(html);
  return head ? html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length) : tag + html;
}

type Side = { of: string; label: string };

/** Item 94 (S73): the pair's Before side, offered in the "against" list: an image, or another frame's text. */
export interface PairBefore {
  path: string;
  label: string;
  image: string | null;
  text: string | null;
}

export function LiveReview({
  frame,
  review,
  running,
  openThreads = 0,
  from,
  pairBefore,
}: {
  frame: ChatFrame;
  review: FrameReview;
  running: boolean;
  /** Item 94, rule 7: Accept warns about open comment threads and does not block. */
  openThreads?: number;
  /** Item 94 (F711): "View r2" opens Compare with that revision on the left. */
  from?: number | null;
  pairBefore?: PairBefore | null;
}) {
  const state = useSyncExternalStore(review.subscribe, review.state, review.state);
  const path = frame.path;
  const revisions = state.view.frames.find((f) => f.path === path)?.revisions ?? [];
  const current = revisions.at(-1) ?? null;
  const [drafts, setDrafts] = useState<{ of: string; list: OdFileVersion[]; error: string | null }>({ of: '', list: [], error: null });
  const [chosen, setChosen] = useState<{ of: string; left: string | null; right: string | null }>({ of: '', left: null, right: null });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);

  // The drafts change when the file does.
  const of = path + '@' + frame.mtime + '@' + (frame.revision ?? '');
  useEffect(() => {
    let live = true;
    review.drafts(path).then(
      (list) => live && setDrafts({ of, list, error: null }),
      (error: unknown) => live && setDrafts({ of, list: [], error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      live = false;
    };
  }, [review, path, of]);

  const sides: Side[] = [
    ...revisions.map((r) => ({ of: 'a:' + r.n, label: 'Accepted r' + r.n + (r === current ? ' (current)' : '') })),
    ...drafts.list.map((d) => ({ of: 'd:' + d.id, label: 'Draft r' + d.version })),
    ...(pairBefore ? [{ of: 'p:before', label: 'Before (pair): ' + pairBefore.path }] : []),
  ];
  const mine = chosen.of === path ? chosen : null;
  const has = (value: string | null | undefined) => !!value && sides.some((s) => s.of === value);
  const latest = drafts.list.at(-1);
  const before = drafts.list.at(-2) ?? latest;
  const right = has(mine?.right) ? mine!.right! : latest ? 'd:' + latest.id : current ? 'a:' + current.n : null;
  const startLeft = from && has('a:' + from) ? 'a:' + from : pairBefore ? 'p:before' : null;
  const left = has(mine?.left) ? mine!.left! : startLeft ?? (current ? 'a:' + current.n : before ? 'd:' + before.id : null);

  const textOf = (side: string | null) => {
    if (!side) return null;
    if (side.startsWith('a:')) return revisions.find((r) => 'a:' + r.n === side)?.content ?? null;
    if (side === 'p:before') return pairBefore?.image ? '' : (pairBefore?.text ?? null);
    return texts[path + '|' + side] ?? null;
  };
  useEffect(() => {
    let live = true;
    setFailed(null);
    for (const side of [left, right]) {
      if (!side?.startsWith('d:') || texts[path + '|' + side] !== undefined) continue;
      review.draftText(path, side.slice(2)).then(
        (text) => live && setTexts((kept) => ({ ...kept, [path + '|' + side]: text })),
        (error: unknown) => live && setFailed(error instanceof Error ? error.message : String(error)),
      );
    }
    return () => {
      live = false;
    };
  }, [review, path, left, right, texts]);

  const a = textOf(left);
  const b = textOf(right);
  const imageSide = (side: string | null) => side === 'p:before' && !!pairBefore?.image;
  const lines = useMemo(() => (a === null || b === null || imageSide(left) || imageSide(right) ? null : diffLines(a, b)), [a, b, left, right]);
  const added = lines?.filter((l) => l.kind === 'add').length ?? 0;
  const removed = lines?.filter((l) => l.kind === 'del').length ?? 0;

  const draft = right?.startsWith('d:') ? drafts.list.find((d) => 'd:' + d.id === right) : undefined;
  const blocked = running || state.busy || state.at !== 'ready';
  // Why Accept is off, said beside it (Aside re-test, 14 Dec): the left side never decides this.
  const acceptWhy = !draft
    ? null
    : running
      ? 'A run is going'
      : state.busy
        ? 'Saving…'
        : state.at !== 'ready'
          ? 'Loading…'
          : b === null
            ? 'Reading the draft…'
            : b === current?.content
              ? 'Same as accepted r' + current!.n + ': nothing new to accept'
              : null;
  const label = (side: string | null) => sides.find((s) => s.of === side)?.label ?? 'Nothing';
  const log = state.view.log.filter((e) => e.target_id === 'frame:' + path).reverse();

  const pick = (which: 'left' | 'right', label: string, value: string | null) => (
    <select
      aria-label={label}
      value={value ?? ''}
      data-does={'Chooses the ' + which + ' side of the comparison'}
      data-feature="F207"
      onChange={(e) => setChosen({ of: path, left, right, [which]: e.target.value })}
    >
      {sides.map((s) => (
        <option key={s.of} value={s.of}>
          {s.label}
        </option>
      ))}
    </select>
  );

  return (
    <div className="ap-live-review">
      <div className="ap-live-reviewbar">
        {current ? <Pill tone="ok" label={'Accepted r' + current.n} /> : <Pill tone="warn" label="Nothing accepted yet" />}
        {pick('left', 'Left side', left)}
        <span>against</span>
        {pick('right', 'Right side', right)}
        <span className="sp-fill" />
        {draft ? (
          <>
            {openThreads ? (
              <span className="ap-rv-warn" role="note" data-feature="F710" data-open-warning={openThreads}>
                {openThreads === 1 ? "1 open comment thread" : openThreads + " open comment threads"} on this frame; you can still accept
              </span>
            ) : null}
            <button
              type="button"
              className="sp-btn ink sm"
              disabled={blocked || b === null || b === current?.content}
              aria-describedby={acceptWhy ? 'ap-accept-why' : undefined}
              data-does={'Accepts draft r' + draft.version + ' of ' + path + ' as the next revision'}
              data-feature="F251"
              onClick={() => b !== null && void review.accept(path, b)}
            >
              Accept draft r{draft.version} as r{(current?.n ?? 0) + 1}
            </button>
            {acceptWhy ? (
              <span className="ap-accept-why" id="ap-accept-why" role="note" data-accept-why="">
                {acceptWhy}
              </span>
            ) : null}
            <button type="button" className="sp-btn ghost sm" disabled={blocked} data-does={'Rejects draft r' + draft.version + ': recorded, no revision made'} data-feature="F252" onClick={() => void review.reject(path, draft.version)}>
              Reject draft r{draft.version}
            </button>
          </>
        ) : null}
      </div>
      {state.problem || drafts.error || failed ? (
        <div className="sp-banner bad" role="alert">
          <p>{state.problem ?? drafts.error ?? failed}</p>
        </div>
      ) : null}
      {state.notice ? (
        <div className="sp-banner" role="status">
          <p>{state.notice}</p>
        </div>
      ) : null}
      {running ? <p className="ap-live-wait">A run is going: decide when it has ended.</p> : null}
      <div className="ap-live-sides">
        {[left, right].map((side, i) => {
          const text = i ? b : a;
          return (
            <figure key={i} className="ap-live-cmp" data-side={i ? 'right' : 'left'}>
              <figcaption>{label(side)}</figcaption>
              {imageSide(side) ? (
                <img className="ap-rv-cmp-img" src={pairBefore!.image!} alt={'Before: ' + pairBefore!.path} data-feature="F692" />
              ) : text === null ? (
                <p className="ap-live-wait" role="status">
                  Reading the page…
                </p>
              ) : (
                <FitFrame title={(i ? 'Right' : 'Left') + ' side: ' + label(side)} srcDoc={withBase(text, folder(frame.src))} />
              )}
            </figure>
          );
        })}
      </div>
      <h3>
        Changed lines
        {lines ? (
          <span>
            {' '}
            +{added} −{removed}
          </span>
        ) : null}
      </h3>
      {imageSide(left) || imageSide(right) ? <p className="ap-live-wait">An image side has no lines to compare.</p> : null}
      {lines && !added && !removed ? <p className="ap-live-wait">The two sides hold the same text.</p> : null}
      {lines && (added || removed) ? (
        <ol className="ap-live-diff">
          {foldDiff(lines).map((l, i) =>
            l.kind === 'skip' ? (
              <li key={i} data-kind="skip">
                {l.count} unchanged lines
              </li>
            ) : (
              <li key={i} data-kind={l.kind}>
                <i>{l.left ?? ''}</i>
                <i>{l.right ?? ''}</i>
                <b>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</b>
                <code>{l.text}</code>
              </li>
            ),
          )}
        </ol>
      ) : null}
      <h3>Accepted revisions</h3>
      {revisions.length ? (
        <ul className="ap-live-history">
          {[...revisions].reverse().map((r) => (
            <li key={r.n} data-revision={r.n}>
              <b>r{r.n}</b>
              {r === current ? (
                <span>current</span>
              ) : (
                <button
                  type="button"
                  className="sp-btn ghost sm"
                  disabled={blocked || r.content === current?.content}
                  data-does={'Makes a new revision holding r' + r.n + ' again and puts that page back'}
                  data-feature="F191"
                  onClick={() => void review.revert(path, r.n)}
                >
                  Revert to r{r.n}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ap-live-wait">None yet. Only you can accept a page.</p>
      )}
      {log.length ? (
        <>
          <h3>Decisions</h3>
          <ul className="ap-live-log">
            {log.map((e) => (
              <li key={String(e.seq)} data-action={e.action}>
                {e.reason}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
