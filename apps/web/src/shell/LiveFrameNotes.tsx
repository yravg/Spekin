// Item 94 (S73-S75, approved 14 Dec 2026): the parts of the live Design board that show what people
// left on a frame. S75 comment threads (F708-F712), S74 NEW / PARTIAL marks and notes (F703-F707),
// S73 Before / After pairs (F692, F700-F702). The page itself never changes: pins sit in a layer
// above it, and the notes go to the hand-off as text beside the pages.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { ChatFrame, ChatImage } from '../data/chat';
import type { PickedElement } from '../data/frame-edit';
import { who, type FramePair, type Mark, type MarkKind, type Thread } from '../data/frame-notes';
import { Icon } from '../ui/Icon';

const TAG: Record<MarkKind, string> = { new: 'NEW', partial: 'PART', note: '✎' };

/**
 * A name a person can read for the element a pin was put on (Aside re-test, 14 Dec): its aria-label,
 * else its text, else its tag, never the raw CSS path. The path stays in the tooltip.
 */
export function elementName(el: Pick<PickedElement, 'selector' | 'label' | 'text' | 'htmlHint'>): string {
  const cut = (v: string) => (v.length > 40 ? v.slice(0, 39).trimEnd() + '…' : v);
  const tag = (/^<\s*([a-z][a-z0-9-]*)/i.exec(el.htmlHint)?.[1] ?? /([a-z][a-z0-9-]*)(?:[.#:[][^>\s]*)?\s*$/i.exec(el.selector)?.[1] ?? '').toLowerCase();
  const aria = /aria-label\s*=\s*"([^"]*)"/i.exec(el.htmlHint)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  const words = aria || el.text.replace(/\s+/g, ' ').trim();
  if (words) return (tag ? tag + ' ' : '') + '“' + cut(words) + '”';
  if (el.label && el.label !== 'element' && !/[>:]/.test(el.label)) return cut(el.label);
  return tag || 'this point';
}

// ---------- pins over the page ----------

export interface PinLayerProps {
  box: { w: number; h: number };
  threads: Thread[];
  marks: Mark[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** S74: a mark pin dragged to a new place (share of the page); absent where marks are read-only. */
  onMove?: (id: string, xPct: number, yPct: number) => void;
}

/** Marks that sit on the same spot are drawn as one pin and a +n bubble (F706). */
function clusters(marks: Mark[]): { lead: Mark; more: number }[] {
  const cells = new Map<string, Mark[]>();
  for (const m of marks) {
    const key = Math.round(m.anchor.x_pct / 5) + ':' + Math.round(m.anchor.y_pct / 4);
    cells.set(key, [...(cells.get(key) ?? []), m]);
  }
  return [...cells.values()].map((all) => ({ lead: all[0]!, more: all.length - 1 }));
}

export function PinLayer({ box, threads, marks, selected, onSelect, onMove }: PinLayerProps) {
  const at = (x: number, y: number) => ({ left: Math.round((x / 100) * box.w) + 'px', top: Math.round((y / 100) * box.h) + 'px' });
  // S74 "Drag a pin to move it": a press that travels more than 4 px moves the mark; a plain click selects it.
  // The drag lives in a ref and is followed on the window, so it does not depend on the pin keeping
  // pointer capture, on React rendering between two quick events, or on the page iframe under the pin
  // passing the pointer back (the Aside re-test of 14 Dec saw a PART pin over the page move 0 px).
  const layer = useRef<HTMLDivElement>(null);
  type Drag = { id: string; sx: number; sy: number; x: number; y: number; moved: boolean; hw: number; hh: number };
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null);
  const dragged = useRef(false);
  // A drop keeps the whole pin inside the frame: its centre stays half a pin (hw, hh, shares of the page) from each edge.
  const share = (clientX: number, clientY: number, hw = 0, hh = 0) => {
    const r = layer.current!.getBoundingClientRect();
    const clamp = (v: number, half: number) => {
      const lo = Math.min(50, half), hi = Math.max(50, 100 - half);
      return Math.max(Math.ceil(lo * 10) / 10, Math.min(Math.floor(hi * 10) / 10, Math.round(v * 10) / 10));
    };
    return { x: clamp(((clientX - r.left) / Math.max(1, r.width)) * 100, hw), y: clamp(((clientY - r.top) / Math.max(1, r.height)) * 100, hh) };
  };
  const moveTo = useRef(onMove);
  moveTo.current = onMove;
  // Window listeners are added on the press itself, so a release that comes before React renders still ends the drag.
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const down = (m: Mark) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!onMove || e.button !== 0) return;
    // No text selection, no native drag and no focus scroll from the press itself.
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    stop.current?.();
    const pin = (e.currentTarget.parentElement ?? e.currentTarget).getBoundingClientRect();
    const page = layer.current?.getBoundingClientRect();
    const hw = page && page.width ? (pin.width / 2 / page.width) * 100 : 0;
    const hh = page && page.height ? (pin.height / 2 / page.height) * 100 : 0;
    live.current = { id: m.id, sx: e.clientX, sy: e.clientY, x: m.anchor.x_pct, y: m.anchor.y_pct, moved: false, hw, hh };
    dragged.current = false;
    setDrag(live.current);
    const move = (ev: PointerEvent) => {
      const d = live.current;
      if (!d || !layer.current) return;
      const moved = d.moved || Math.abs(ev.clientX - d.sx) + Math.abs(ev.clientY - d.sy) > 4;
      if (!moved) return;
      const p = share(ev.clientX, ev.clientY, d.hw, d.hh);
      live.current = { ...d, moved, x: p.x, y: p.y };
      setDrag(live.current);
    };
    const end = (ev: PointerEvent) => {
      // The place where the button is let go counts, even if no move came before it.
      if (ev.type === 'pointerup') move(ev);
      const d = live.current;
      stop.current?.();
      setDrag(null);
      if (!d) return;
      dragged.current = d.moved;
      if (d.moved && ev.type === 'pointerup') moveTo.current?.(d.id, d.x, d.y);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    stop.current = () => {
      live.current = null;
      stop.current = null;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
    };
  };
  return (
    <div className={'ap-rv-layer' + (drag ? ' held' : '')} ref={layer} style={{ width: box.w + 'px', height: box.h + 'px' }} data-pins={threads.length + marks.length}>
      {threads.map((t, i) => (
        <button
          key={t.id}
          type="button"
          className={'ap-rv-pin cm' + (t.status === 'resolved' ? ' done' : '') + (selected === t.id ? ' sel' : '')}
          style={at(t.anchor.x_pct, t.anchor.y_pct)}
          aria-label={'Comment thread ' + (i + 1)}
          aria-pressed={selected === t.id}
          data-does="Opens this comment thread in the Comments pane"
          data-feature="F708"
          data-thread={t.id}
          onClick={() => onSelect(t.id)}
        >
          {t.status === 'resolved' ? '✓' : i + 1}
        </button>
      ))}
      {clusters(marks).map(({ lead, more }) => (
        <span key={lead.id} className={'ap-rv-mark-at' + (drag?.id === lead.id && drag.moved ? ' dragging' : '')} style={drag?.id === lead.id && drag.moved ? at(drag.x, drag.y) : at(lead.anchor.x_pct, lead.anchor.y_pct)}>
          <button
            type="button"
            className={'ap-rv-pin mk ' + lead.kind + (selected === lead.id ? ' sel' : '')}
            aria-pressed={selected === lead.id}
            data-does={onMove ? 'Highlights this mark; drag it to move it (or select it and press Move)' : 'Highlights this mark and its row in the Marks list'}
            data-feature={lead.kind === 'note' ? 'F705' : 'F704'}
            data-mark={lead.id}
            onPointerDown={down(lead)}
            onClick={() => {
              // The click that ends a drag is not a selection.
              if (dragged.current) dragged.current = false;
              else onSelect(lead.id);
            }}
          >
            {TAG[lead.kind]} {lead.kind === 'note' ? '' : (lead.feature ?? lead.label)}
          </button>
          {more ? (
            <span className="ap-rv-more" data-feature="F706" aria-label={more + ' more marks here'}>
              +{more}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

// ---------- S75 · the Comments pane ----------

export interface CommentsPaneProps {
  frame: ChatFrame;
  /** The frame's current accepted revision, 0 for a draft. */
  current: number;
  threads: Thread[];
  /** Thread ids whose element is not in the current page any more. */
  gone: Set<string>;
  selected: string | null;
  canWrite: boolean;
  busy: boolean;
  placing: boolean;
  /** Where a new thread will start, once the page was clicked. */
  draft: { selector: string | null; name: string | null } | null;
  onSelect: (id: string) => void;
  onStart: (body: string) => void;
  onCancel: () => void;
  onReply: (id: string, body: string) => void;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  onAsk: (id: string) => void;
  onPlace: (id: string) => void;
  onCompare: (revision: number) => void;
}

function Reply({ id, disabled, onReply }: { id: string; disabled: boolean; onReply: (id: string, body: string) => void }) {
  const [words, setWords] = useState('');
  return (
    <div className="ap-rv-reply">
      <input
        value={words}
        placeholder="Reply…"
        aria-label="Reply"
        disabled={disabled}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && words.trim()) {
            onReply(id, words);
            setWords('');
          }
        }}
      />
      <button
        type="button"
        className="sp-btn ghost sm"
        disabled={disabled || !words.trim()}
        data-does="Adds your reply to this thread"
        data-feature="F709"
        onClick={() => {
          onReply(id, words);
          setWords('');
        }}
      >
        Reply
      </button>
    </div>
  );
}

export function ThreadCard({
  thread,
  n,
  current,
  gone,
  open,
  canWrite,
  busy,
  onSelect,
  onReply,
  onResolve,
  onReopen,
  onAsk,
  onPlace,
  onCompare,
}: {
  thread: Thread;
  n: number;
  current: number;
  gone: boolean;
  open: boolean;
  canWrite: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onReply: (id: string, body: string) => void;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  onAsk?: (id: string) => void;
  onPlace?: (id: string) => void;
  onCompare?: (revision: number) => void;
}) {
  const first = thread.comments[0];
  const older = thread.revision < current;
  const resolved = thread.status === 'resolved';
  if (!open) {
    return (
      <button
        type="button"
        className={'ap-rv-it' + (resolved ? ' done' : '')}
        data-does="Opens this thread"
        data-feature="F709"
        data-thread={thread.id}
        onClick={() => onSelect(thread.id)}
      >
        <span className="dim">
          {n} · {who(first?.by ?? '')} · on r{thread.revision}
          {resolved ? ' · resolved' : ''}
        </span>
        <span className="tx">{first?.body}</span>
      </button>
    );
  }
  return (
    <div className={'ap-rv-it on th' + (older ? ' moved' : '')} data-thread={thread.id} data-feature="F709">
      {older && !gone ? (
        <p className="ap-rv-flag" data-feature="F711">
          on r{thread.revision} · page changed since
        </p>
      ) : null}
      {gone ? (
        <p className="ap-rv-flag" data-feature="F711">
          {n} · {who(first?.by ?? '')} · on r{thread.revision} · its element is gone in r{current}
        </p>
      ) : null}
      {thread.comments.map((c) => (
        <div key={c.id} className={'ap-rv-cm ' + c.kind}>
          <b>{who(c.by)}</b> · {c.id === 'c1' ? 'on r' + thread.revision + ' · ' : ''}
          {new Date(c.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
          <br />
          {c.body}
        </div>
      ))}
      {resolved ? (
        <p className="dim">Resolved by {who(thread.resolved_by ?? '')}.</p>
      ) : canWrite ? (
        <Reply id={thread.id} disabled={busy} onReply={onReply} />
      ) : null}
      <div className="ap-rv-acts">
        {older && onCompare ? (
          <>
            <button type="button" className="sp-btn ghost sm" data-does={'Opens Compare with r' + thread.revision + ', the revision this thread was made on'} data-feature="F711" onClick={() => onCompare(thread.revision)}>
              View r{thread.revision}
            </button>
            <button type="button" className="sp-btn ghost sm" data-does={'Compares r' + thread.revision + ' with the current r' + current} data-feature="F711" onClick={() => onCompare(thread.revision)}>
              Compare r{thread.revision} · r{current}
            </button>
          </>
        ) : null}
        {gone && canWrite && onPlace && !resolved ? (
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Click the page to put this thread on an element again" data-feature="F711" onClick={() => onPlace(thread.id)}>
            Place again
          </button>
        ) : null}
        {canWrite && resolved ? (
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Opens this thread again" data-feature="F709" onClick={() => onReopen(thread.id)}>
            Reopen
          </button>
        ) : null}
        {canWrite && !resolved ? (
          <button type="button" className="sp-btn ink sm" disabled={busy} data-does="Marks this thread as done; only people resolve" data-feature="F709" onClick={() => onResolve(thread.id)}>
            Resolve
          </button>
        ) : null}
        {canWrite && !resolved && onAsk ? (
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Puts this thread into the Design chat as a change request; the answer comes back here" data-feature="F712" onClick={() => onAsk(thread.id)}>
            Ask the agent
          </button>
        ) : null}
      </div>
    </div>
  );
}

function NewThread({ current, name, selector, busy, onStart, onCancel }: { current: number; name: string | null; selector: string | null; busy: boolean; onStart: (body: string) => void; onCancel: () => void }) {
  const [words, setWords] = useState('');
  return (
    <div className="ap-rv-it on th" role="dialog" aria-label="New comment">
      <p className="dim" title={selector ?? undefined}>
        New thread on r{current}
        {name ? ' · ' + name : ''}
      </p>
      <textarea rows={3} autoFocus value={words} aria-label="Comment" placeholder="What should change here?" onChange={(e) => setWords(e.target.value)} />
      <div className="ap-rv-acts">
        <button type="button" className="sp-btn ghost sm" data-does="Closes this without a thread" data-feature="F708" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="sp-btn ink sm" disabled={busy || !words.trim()} data-does="Starts a thread at this point, kept with this revision" data-feature="F708" onClick={() => onStart(words)}>
          Comment
        </button>
      </div>
    </div>
  );
}

export function CommentsPane(p: CommentsPaneProps) {
  const [tab, setTab] = useState<'open' | 'resolved'>('open');
  const open = p.threads.filter((t) => t.status === 'open');
  const resolved = p.threads.filter((t) => t.status === 'resolved');
  const shown = tab === 'open' ? open : resolved;
  const number = (t: Thread) => p.threads.indexOf(t) + 1;
  return (
    <div className="ap-rv-pane" aria-label="Comments">
      <h4>
        Comments · {open.length} open
        <span className="ap-rv-tabs" role="group" aria-label="Show">
          <button type="button" className="sp-btn ghost sm" aria-pressed={tab === 'open'} data-does="Shows the open threads" data-feature="F710" onClick={() => setTab('open')}>
            Open
          </button>
          <button type="button" className="sp-btn ghost sm" aria-pressed={tab === 'resolved'} data-does="Shows the resolved threads" data-feature="F710" onClick={() => setTab('resolved')}>
            Resolved {resolved.length}
          </button>
        </span>
      </h4>
      {p.draft ? <NewThread current={p.current} name={p.draft.name} selector={p.draft.selector} busy={p.busy} onStart={p.onStart} onCancel={p.onCancel} /> : null}
      {!p.threads.length && !p.draft ? (
        <>
          <p className="dim">No threads on this frame.</p>
          <p className="ap-rv-it">A thread stays on this frame and remembers revision r{p.current}.</p>
        </>
      ) : null}
      {p.threads.length && !shown.length ? <p className="dim">{tab === 'open' ? 'No open threads.' : 'No resolved threads.'}</p> : null}
      <div className="ap-rv-list">
        {shown.map((t) => (
          <ThreadCard
            key={t.id}
            thread={t}
            n={number(t)}
            current={p.current}
            gone={p.gone.has(t.id)}
            open={p.selected === t.id || (shown.length <= 2 && t === shown[0])}
            canWrite={p.canWrite}
            busy={p.busy}
            onSelect={p.onSelect}
            onReply={p.onReply}
            onResolve={p.onResolve}
            onReopen={p.onReopen}
            onAsk={p.onAsk}
            onPlace={p.onPlace}
            onCompare={p.onCompare}
          />
        ))}
      </div>
    </div>
  );
}

// ---------- S74 · the Marks pane and the New mark dialog ----------

export function MarksPane({
  marks,
  current,
  selected,
  canWrite,
  busy,
  onSelect,
  onPlace,
  onDelete,
}: {
  marks: Mark[];
  current: number;
  selected: string | null;
  canWrite: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onPlace: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [only, setOnly] = useState<'all' | 'new' | 'partial'>('all');
  const lost = marks.filter((m) => m.lost_on !== null && m.lost_on !== undefined);
  const found = marks
    .filter((m) => !lost.includes(m))
    .filter((m) => only === 'all' || m.kind === only)
    .sort((a, b) => (a.kind === 'note' ? 1 : 0) - (b.kind === 'note' ? 1 : 0) || (a.feature ?? '~').localeCompare(b.feature ?? '~', 'en', { numeric: true }));
  const row = (m: Mark) => (
    <div key={m.id} className={'ap-rv-it mk' + (selected === m.id ? ' on' : '')} data-mark={m.id}>
      <button type="button" className="ap-rv-row" aria-pressed={selected === m.id} data-does="Highlights this mark on the page" data-feature="F706" onClick={() => onSelect(m.id)}>
        {m.kind === 'note' ? (
          <span className="ap-rv-tag nt">✎ Note</span>
        ) : (
          <span className={'ap-rv-tag ' + m.kind}>
            {TAG[m.kind]}
            {m.feature ? ' · ' + m.feature : ''}
          </span>
        )}
        <b>{m.label}</b>
        {m.note ? <span className="dim">{m.note}</span> : null}
      </button>
      {selected === m.id && canWrite ? (
        <span className="ap-rv-acts">
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Click the page to move this mark" data-feature="F704" onClick={() => onPlace(m.id)}>
            Move
          </button>
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Removes this mark; the page does not change" data-feature="F704" onClick={() => onDelete(m.id)}>
            Delete
          </button>
        </span>
      ) : null}
    </div>
  );
  return (
    <div className="ap-rv-pane" aria-label="Marks">
      <h4>
        Marks · {marks.length}
        <span className="ap-rv-tabs" role="group" aria-label="Show marks">
          {(['all', 'new', 'partial'] as const).map((k) => (
            <button key={k} type="button" className="sp-btn ghost sm" aria-pressed={only === k} data-does={'Shows ' + (k === 'all' ? 'every mark' : k.toUpperCase() + ' marks only')} data-feature="F706" onClick={() => setOnly(k)}>
              {k === 'all' ? 'All' : k === 'new' ? 'NEW' : 'PART'}
            </button>
          ))}
        </span>
      </h4>
      {!marks.length ? <p className="dim">No marks on this frame. Click the page to add one; nothing is sent to the agent.</p> : null}
      {lost.length ? (
        <div className="ap-rv-lost" data-feature="F707">
          <b>Lost on r{current} ({lost.length})</b>
          {lost.map((m) => (
            <div key={m.id} className="ap-rv-it mk" data-mark={m.id}>
              <span>
                {TAG[m.kind]} {m.feature ?? ''} · {m.label || m.note}
              </span>
              {canWrite ? (
                <span className="ap-rv-acts">
                  <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Click the page to put this mark on an element of this revision" data-feature="F707" onClick={() => onPlace(m.id)}>
                    Place again
                  </button>
                  <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Removes this mark" data-feature="F707" onClick={() => onDelete(m.id)}>
                    Delete
                  </button>
                </span>
              ) : null}
            </div>
          ))}
          <p className="dim">Found ({marks.length - lost.length}) · moved with their element</p>
        </div>
      ) : null}
      <div className="ap-rv-list">{found.map(row)}</div>
    </div>
  );
}

export function NewMark({
  current,
  name,
  selector,
  busy,
  onAdd,
  onCancel,
}: {
  current: number;
  name: string | null;
  selector: string | null;
  busy: boolean;
  onAdd: (m: { kind: MarkKind; feature: string | null; label: string; note: string }) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<MarkKind>('new');
  const [feature, setFeature] = useState('');
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const badFeature = feature.trim() !== '' && !/^F\d{1,5}$/.test(feature.trim());
  const ready = kind === 'note' ? note.trim() !== '' : (label.trim() !== '' || feature.trim() !== '') && !badFeature;
  return (
    <div className="ap-rv-dialog" role="dialog" aria-label="New mark" data-feature="F704">
      <h4>New mark</h4>
      <span className="ap-rv-tabs" role="group" aria-label="Kind">
        {(['new', 'partial', 'note'] as const).map((k) => (
          <button key={k} type="button" className="sp-btn ghost sm" aria-pressed={kind === k} data-does={k === 'note' ? 'A free-text note pin (navy)' : 'Marks this part as ' + k.toUpperCase()} data-feature={k === 'note' ? 'F705' : 'F704'} onClick={() => setKind(k)}>
            {k === 'new' ? 'NEW' : k === 'partial' ? 'PARTIAL' : '✎ Note'}
          </button>
        ))}
      </span>
      {kind !== 'note' ? (
        <label>
          Feature
          <input value={feature} placeholder="F687" aria-invalid={badFeature} onChange={(e) => setFeature(e.target.value)} />
        </label>
      ) : null}
      <label>
        Label
        <input value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="dim" title={selector ?? undefined}>
        On {name ?? 'this point'} · r{current}
      </p>
      <div className="ap-rv-acts">
        <button type="button" className="sp-btn ghost sm" data-does="Closes this without a mark" data-feature="F704" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="sp-btn ink sm" disabled={busy || !ready} data-does="Saves the mark beside the page; the page file does not change" data-feature="F704" onClick={() => onAdd({ kind, feature: kind === 'note' || !feature.trim() ? null : feature.trim(), label, note })}>
          Add mark
        </button>
      </div>
    </div>
  );
}

// ---------- S73 · pairs on the board ----------

export function PairDialog({
  frame,
  frames,
  images,
  suggested,
  busy,
  onPair,
  onCancel,
}: {
  frame: ChatFrame;
  frames: ChatFrame[];
  images: ChatImage[];
  suggested: string | null;
  busy: boolean;
  onPair: (before: { kind: 'frame' | 'image'; path: string }, labels: { before: string; after: string }) => void;
  onCancel: () => void;
}) {
  const shots = [...images].sort((a, b) => (a.path === suggested ? -1 : b.path === suggested ? 1 : a.path.localeCompare(b.path)));
  const others = frames.filter((f) => f.path !== frame.path);
  const first = shots[0] ? { kind: 'image' as const, path: shots[0].path } : others[0] ? { kind: 'frame' as const, path: others[0].path } : null;
  const [pick, setPick] = useState(first);
  const [before, setBefore] = useState('Today (live app)');
  const [after, setAfter] = useState('With the feature');
  const option = (kind: 'frame' | 'image', path: string, label: ReactNode) => (
    <label key={kind + path} className={'ap-rv-opt' + (pick?.path === path ? ' on' : '')}>
      <input type="radio" name="before" checked={pick?.path === path} onChange={() => setPick({ kind, path })} />
      {label}
    </label>
  );
  return (
    <div className="ap-rv-dialog wide" role="dialog" aria-label={'Pair ' + frame.path + ' with a Before'} data-feature="F700">
      <h4>Pair {frame.title} with a Before</h4>
      <p className="dim">The Before side is shown when you switch; neither file changes.</p>
      <div className="ap-rv-opts">
        {shots.map((i) =>
          option(
            'image',
            i.path,
            <>
              <b>Screenshot</b> {i.path}
              {i.path === suggested ? <span className="dim"> · suggested: same name as the frame</span> : null}
            </>,
          ),
        )}
        {others.map((f) =>
          option(
            'frame',
            f.path,
            <>
              <b>Frame</b> {f.path}
            </>,
          ),
        )}
        {!shots.length && !others.length ? <p className="dim">No other frame and no image in this project yet. Upload a screenshot under before/ with the board's image upload.</p> : null}
      </div>
      <label>
        Before label
        <input value={before} onChange={(e) => setBefore(e.target.value)} />
      </label>
      <label>
        After label
        <input value={after} onChange={(e) => setAfter(e.target.value)} />
      </label>
      <div className="ap-rv-acts">
        <button type="button" className="sp-btn ghost sm" data-does="Closes this without a pair" data-feature="F700" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="sp-btn ink sm" disabled={busy || !pick} data-does="Pairs the two; the board shows one card with a Before | After switch" data-feature="F700" onClick={() => pick && onPair(pick, { before, after })}>
          Pair
        </button>
      </div>
    </div>
  );
}

/** The Before | After switch on a frame head (F701); its health (F702) is drawn on the thumbnail. */
export function PairSwitch({
  pair,
  side,
  onSide,
}: {
  pair: FramePair;
  side: 'before' | 'after';
  onSide: (side: 'before' | 'after') => void;
}) {
  return (
    <>
      <span className="ap-rv-seg" role="group" aria-label="Side" data-feature="F701">
        <button type="button" aria-pressed={side === 'before'} data-does={'Shows the Before side: ' + pair.before.path} data-feature="F701" onClick={() => onSide('before')}>
          Before
        </button>
        <button type="button" aria-pressed={side === 'after'} data-does={'Shows the After side: ' + pair.after} data-feature="F701" onClick={() => onSide('after')}>
          After
        </button>
      </span>
    </>
  );
}

/** S74 on the board: small boards show counts, not labels; pins group by area of the thumbnail. */
export function BoardMarks({ marks, w, h }: { marks: Mark[]; w: number; h: number }) {
  const cells = new Map<string, { x: number; y: number; n: number; kind: MarkKind }>();
  for (const m of marks) {
    if (m.lost_on !== null && m.lost_on !== undefined) continue;
    const cx = Math.min(2, Math.floor(m.anchor.x_pct / 33.34));
    const cy = Math.min(2, Math.floor(m.anchor.y_pct / 33.34));
    const key = cx + ':' + cy;
    const had = cells.get(key);
    cells.set(key, had ? { ...had, n: had.n + 1 } : { x: (cx + 0.5) / 3, y: (cy + 0.5) / 3, n: 1, kind: m.kind });
  }
  return (
    <span className="ap-rv-layer" style={{ width: w + 'px', height: h + 'px' }} aria-hidden="true" data-feature="F703">
      {[...cells.values()].map((c) => (
        <span key={c.x + ':' + c.y} className={'ap-rv-bubble ' + c.kind} style={{ left: Math.round(c.x * w) + 'px', top: Math.round(c.y * h) + 'px' }}>
          {c.n > 1 ? '+' + c.n : 1}
        </span>
      ))}
    </span>
  );
}

/** F702 on the thumbnail: the After side moved on since pairing, or the Before side is gone. */
export function PairHealth({ pair, moved, gone }: { pair: FramePair; moved: number | null; gone: boolean }) {
  if (!moved && !gone) return null;
  return (
    <span className="ap-rv-health" data-feature="F702">
      {moved ? (
        <span className="ap-rv-warn" title={'Paired at r' + pair.after_rev_at_pair + '; the After side is now r' + moved}>
          paired at r{pair.after_rev_at_pair} · now r{moved}
        </span>
      ) : null}
      {gone ? <span className="ap-rv-bad">Before file is gone</span> : null}
    </span>
  );
}

/** Open-thread count on a frame head (F710). */
export function OpenCount({ open, all }: { open: number; all: number }) {
  if (!all) return null;
  return open ? (
    <span className="ap-rv-count" data-feature="F710" data-open={open}>
      <Icon name="comment" size={11} /> {open} open
    </span>
  ) : (
    <span className="ap-rv-count ok" data-feature="F710" data-open={0}>
      ✓ all resolved
    </span>
  );
}
