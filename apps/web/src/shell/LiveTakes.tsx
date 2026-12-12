import { useState } from 'react';
import type { ChatFrame } from '../data/chat';
import { TAKES } from '../data/frame-edit';
import { takeName } from '../data/takes';
import { CELL, PAGE, SANDBOX, ZOOM } from './live-frame';

// S31 for a real project (card OD-A4): the current draft of one page beside its takes, each take a
// page of its own the agent wrote. Keeping a take makes it the page's next draft; the others stay as
// takes and are never part of the board's frames.

function Page({ frame, label, children }: { frame: ChatFrame; label: string; children?: React.ReactNode }) {
  return (
    <article className="ap-live-take" data-take={frame.path} style={{ width: CELL.w + 'px' }}>
      <div className="can-fh">
        <b>{label}</b>
        <span className="t">{frame.path}</span>
        {frame.revision ? <span className="r">r{frame.revision}</span> : null}
      </div>
      <div className="ap-live-thumb" style={{ width: CELL.w + 'px', height: CELL.h + 'px' }}>
        <iframe key={frame.src} className="ap-live-page" title={label + ' of ' + frame.path} sandbox={SANDBOX} src={frame.src} style={{ width: PAGE.w + 'px', height: PAGE.h + 'px', transform: 'scale(' + ZOOM + ')' }} />
      </div>
      {children}
    </article>
  );
}

export function LiveTakes({ frame, takes, disabled, onMake, onPick }: { frame: ChatFrame; takes: ChatFrame[]; disabled: boolean; onMake: (count: number, note: string) => void; onPick: (take: string) => void }) {
  const [count, setCount] = useState<number>(TAKES.usual);
  const [note, setNote] = useState('');
  // The newest request first; its takes in order.
  const newest = new Map<string, number>();
  for (const t of takes) {
    const batch = takeName(t.path)!.batch;
    newest.set(batch, Math.max(newest.get(batch) ?? 0, t.mtime));
  }
  const ordered = [...takes].sort((a, b) => {
    const x = takeName(a.path)!;
    const y = takeName(b.path)!;
    return newest.get(y.batch)! - newest.get(x.batch)! || x.batch.localeCompare(y.batch) || x.n - y.n;
  });
  const step = (by: number) => setCount((n) => Math.min(TAKES.max, Math.max(TAKES.min, n + by)));
  return (
    <div className="ap-live-takes" aria-label={'Takes of ' + frame.title}>
      <div className="ap-live-asktakes">
        <span>Takes</span>
        <button type="button" className="sp-btn ghost sm" aria-label="Fewer takes" disabled={count <= TAKES.min} data-does="Asks for one take fewer" data-feature="F228" onClick={() => step(-1)}>
          −
        </button>
        <b aria-live="polite">{count}</b>
        <button type="button" className="sp-btn ghost sm" aria-label="More takes" data-does="Asks for one take more" data-feature="F228" disabled={count >= TAKES.max} onClick={() => step(1)}>
          +
        </button>
        <input
          type="text"
          value={note}
          aria-label="What should the takes try?"
          placeholder="What should the takes try? (optional)"
          data-does="Holds what the takes should try"
          data-feature="F215"
          onChange={(e) => setNote(e.target.value)}
        />
        <button type="button" className="sp-btn ink sm" disabled={disabled} data-does={'Runs your agent to write ' + count + ' takes of ' + frame.path + ' into their own files'} data-feature="F215" onClick={() => onMake(count, note)}>
          Make takes
        </button>
        <span className="ap-live-wait">Local CLI: no Spekin credits. {frame.path} stays as it is.</span>
      </div>
      <div className="ap-live-takegrid">
        <Page frame={frame} label="Current draft" />
        {ordered.map((take) => {
          const n = takeName(take.path)!.n;
          return (
            <Page key={take.path} frame={take} label={'Take ' + n}>
              <button type="button" className="sp-btn ghost sm" disabled={disabled} data-does={'Makes ' + take.path + ' the next draft of ' + frame.path + '; the other takes are kept'} data-feature="F205" onClick={() => onPick(take.path)}>
                Keep take {n}
              </button>
            </Page>
          );
        })}
        {ordered.length ? null : <p className="ap-live-wait">No takes yet. They appear here when the run writes them.</p>}
      </div>
    </div>
  );
}
