// Item 94 on a phone (rule 5, approved 14 Dec 2026): threads can be read, replied to and resolved in a
// bottom sheet; marks and pairs are read-only here (they are placed and paired on a computer).
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { odRawUrl } from '../data/od-run';
import type { FrameNotes } from '../data/frame-notes';
import { MarksPane, PinLayer, ThreadCard } from '../shell/LiveFrameNotes';
import { Sheet } from './T01Parts';

export function usePhoneNotes({
  notes,
  projectId,
  path,
  current,
  canWrite,
}: {
  notes: FrameNotes;
  projectId: string;
  path: string;
  current: number;
  canWrite: boolean;
}): {
  overlay: ((box: { w: number; h: number }) => ReactNode) | undefined;
  bar: ReactNode;
  /** S73 phone: the read-only Before | After switch on a paired row of the frame list. */
  rowSwitch: (path: string) => ReactNode;
  /** The Before picture of a paired row while it shows its Before side. */
  rowThumb: (path: string) => ReactNode;
} {
  const noted = useSyncExternalStore(notes.subscribe, notes.state, notes.state);
  const [sheet, setSheet] = useState<'comments' | 'marks' | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sides, setSides] = useState<Record<string, boolean>>({});
  const before = !!sides[path];
  const setBefore = (on: boolean, of = path) => setSides((had) => ({ ...had, [of]: on }));
  const pairOf = (of: string) => noted.view.pairs.find((p) => p.after === of);
  const seg = (of: string) => {
    const p = pairOf(of);
    if (!p) return null;
    const on = !!sides[of];
    return (
      <span className="ap-rv-seg" role="group" aria-label={'Side of ' + of} data-feature="F701">
        <button type="button" aria-pressed={on} data-does={'Shows the Before side: ' + p.before.path} data-feature="F701" onClick={() => setBefore(true, of)}>
          Before
        </button>
        <button type="button" aria-pressed={!on} data-does="Shows the After side" data-feature="F701" onClick={() => setBefore(false, of)}>
          After
        </button>
      </span>
    );
  };
  const rowThumb = (of: string) => {
    const p = pairOf(of);
    if (!p || !sides[of] || p.before.kind !== 'image') return null;
    return (
      <span className="mod-th" aria-hidden="true">
        <img className="ap-rv-before" src={odRawUrl(projectId, p.before.path, 0)} alt="" />
      </span>
    );
  };
  const threads = noted.view.threads.filter((t) => t.path === path);
  const marks = noted.view.marks.filter((m) => m.path === path);
  const open = threads.filter((t) => t.status === 'open');
  const pair = noted.view.pairs.find((p) => p.after === path);
  const pick = (id: string) => {
    setChosen(id);
    setSheet(threads.some((t) => t.id === id) ? 'comments' : 'marks');
  };
  const overlay =
    threads.length || marks.length
      ? (box: { w: number; h: number }) => <PinLayer box={box} threads={open} marks={marks.filter((m) => m.lost_on === null || m.lost_on === undefined)} selected={chosen} onSelect={pick} />
      : undefined;
  const bar = (
    <>
      {threads.length || marks.length || pair ? (
        <div className="mod-acts ap-rv-phone" data-feature="F709">
          {threads.length ? (
            <button type="button" className="mod-b ghost grow" data-does="Opens the comment threads of this frame in a sheet; reply and resolve here" data-feature="F709" onClick={() => setSheet('comments')}>
              ✉ Comments {open.length}
            </button>
          ) : null}
          {marks.length ? (
            <button type="button" className="mod-b ghost grow" data-does="Lists the marks of this frame; they are added on a computer" data-feature="F706" onClick={() => setSheet('marks')}>
              ◈ Marks {marks.length}
            </button>
          ) : null}
          {seg(path)}
        </div>
      ) : null}
      {pair && before ? (
        pair.before.kind === 'image' ? (
          <img className="ap-rv-before ap-rv-phone-before" src={odRawUrl(projectId, pair.before.path, 0)} alt={'Before: ' + pair.before.path} />
        ) : (
          <p className="ap-rv-flag">Before: {pair.before.path}. Open it from the frame list.</p>
        )
      ) : null}
      {sheet === 'comments' ? (
        <Sheet label="Comment threads" feature="F709" onClose={() => setSheet(null)}>
          <div className="ap-rv-sheet-list">
            {(open.length ? open : threads).map((t) => (
              <ThreadCard
                key={t.id}
                thread={t}
                n={threads.indexOf(t) + 1}
                current={current}
                gone={false}
                open={chosen === t.id || t === (open[0] ?? threads[0])}
                canWrite={canWrite}
                busy={noted.busy}
                onSelect={setChosen}
                onReply={(id, body) => void notes.reply(id, body)}
                onResolve={(id) => void notes.resolve(id)}
                onReopen={(id) => void notes.reopen(id)}
              />
            ))}
            <button type="button" className="mod-b ghost grow" data-does="Closes the sheet" data-feature="F353" onClick={() => setSheet(null)}>
              Close
            </button>
          </div>
        </Sheet>
      ) : null}
      {sheet === 'marks' ? (
        <Sheet label="Marks" feature="F706" onClose={() => setSheet(null)}>
          <MarksPane marks={marks} current={current} selected={chosen} canWrite={false} busy={noted.busy} onSelect={setChosen} onPlace={() => {}} onDelete={() => {}} />
          <p className="ap-rv-flag">Marks are added and moved on a computer.</p>
          <button type="button" className="mod-b ghost grow" data-does="Closes the sheet" data-feature="F353" onClick={() => setSheet(null)}>
            Close
          </button>
        </Sheet>
      ) : null}
    </>
  );
  return { overlay, bar, rowSwitch: seg, rowThumb };
}
