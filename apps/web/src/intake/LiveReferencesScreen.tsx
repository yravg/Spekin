import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { IntakeIcon } from '../projects/IntakeIcon';
import { LiveRunChat } from '../shell/LiveChatParts';
import { designPath } from '../shell/designPath';
import type { LiveStyle } from '../style/live-style';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { REFERENCE_TYPES, referenceSrc, type LiveReferences, type UploadItem, type UploadStatus } from './live-references';

// S28 Reference intake of a real project (card OD-A5): real images chosen or dropped, checked here
// and by the server, kept by the engine in the project folder, and listed as the files they are.
// Sample mode never draws this.

const size = (bytes: number) => (bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB');
const plural = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

const STATUS: Record<UploadStatus, ['ok' | 'warn' | 'bad' | 'mute', string]> = {
  waiting: ['mute', 'Waiting'],
  uploading: ['warn', 'Uploading'],
  added: ['ok', 'Added'],
  refused: ['bad', 'Refused'],
  failed: ['bad', 'Failed'],
};

function Row({ item, onRetry, onDismiss }: { item: UploadItem; onRetry: () => void; onDismiss: () => void }) {
  const [tone, label] = STATUS[item.status];
  const bad = item.status === 'refused' || item.status === 'failed';
  return (
    <div className={'int-file ap-live-upload' + (bad ? ' bad' : '')} data-upload={item.status} data-feature="F148">
      <span className="th">{item.preview ? <img src={item.preview} alt="" /> : null}</span>
      <span className="nm">
        {item.name}
        <small>{item.reason ?? size(item.bytes)}</small>
      </span>
      <span className="rt">
        <Pill tone={tone} label={label} />
        {item.status === 'failed' ? <Btn label="Retry" sm does={'Sends ' + item.name + ' again; images already added are kept and nothing is added twice'} feature="F148" onClick={onRetry} /> : null}
        {item.status !== 'waiting' && item.status !== 'uploading' ? (
          <button type="button" className="sp-ibtn sm" aria-label={'Clear ' + item.name} data-does={'Clears ' + item.name + ' from this list; nothing is removed from the project'} data-feature="F148" onClick={onDismiss}>
            <Icon name="x" size={14} />
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** Asks before a file is deleted. Cancel has the focus, so Enter keeps the file. */
function ConfirmRemove({ name, onCancel, onRemove }: { name: string; onCancel: () => void; onRemove: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div
      className="ap-live-confirm"
      onClick={(e) => (e.target === e.currentTarget ? onCancel() : undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        // The two buttons are all there is: Tab stays between them.
        if (e.key === 'Tab') {
          e.preventDefault();
          (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
        }
      }}
    >
      <div role="alertdialog" aria-modal="true" aria-labelledby="ap-remove-title" aria-describedby="ap-remove-text" data-feature="F147">
        <b id="ap-remove-title">Remove {name}?</b>
        <p id="ap-remove-text">The file is deleted from this project on this computer. This cannot be undone.</p>
        <div className="ap-live-actions">
          <button ref={cancel} type="button" className="sp-btn ghost sm" data-does="Closes this question and keeps the file" data-feature="F147" onClick={onCancel}>
            Cancel
          </button>
          <button ref={confirm} type="button" className="sp-btn ghost sm mod-danger" data-does={'Deletes ' + name + ' from this project'} data-feature="F147" onClick={onRemove}>
            Remove reference
          </button>
        </div>
      </div>
    </div>
  );
}

export function LiveReferencesScreen({
  project,
  chat,
  references,
  style,
  banner,
}: {
  project: LiveProject;
  chat: LiveChat;
  references: LiveReferences;
  style: LiveStyle;
  banner?: ReactNode;
}) {
  const state = useSyncExternalStore(references.subscribe, references.state, references.state);
  const talk = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const looks = useSyncExternalStore(style.subscribe, style.state, style.state);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    void chat.load();
    void references.load();
  }, [chat, references]);

  const { list, items, consent, limits, keepDays, removing, removeProblem } = state;
  /** The reference a person is asked about, and the button that asked. */
  const [asked, setAsked] = useState<{ path: string; from: HTMLElement } | null>(null);
  const close = () => {
    asked?.from.focus();
    setAsked(null);
  };
  const ready = state.at === 'ready';
  const busy = talk.run !== null || looks.running;
  const open = ready && consent;
  const turnedAway = items.filter((i) => i.status === 'refused' || i.status === 'failed');
  const sending = items.filter((i) => i.status === 'waiting' || i.status === 'uploading').length;
  const rule = 'PNG, JPEG or WebP · ' + limits.maxBytes / (1024 * 1024) + ' MB each · ' + limits.maxPerBatch + ' per batch · kept ' + keepDays + ' days';

  const choose = () => input.current?.click();
  const add = (files: FileList | null) => {
    if (open && files?.length) void references.add(Array.from(files));
  };
  const drag = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      add(e.dataTransfer.files);
    },
  };
  const learn = () => {
    void style.learn(list.map((r) => r.path));
    navigate(designPath(project.id, 'style'));
  };

  return (
    <>
      <LiveRunChat
        scope="design"
        chat={chat}
        projectId={project.id}
        title="Design chat"
        sub={plural(list.length, 'reference')}
        placeholder="Describe a screen to design…"
        intro="Add screenshots of an app you like. Learn style then reads them with your own agent and writes DESIGN.md as a draft."
        onSubmit={(text) => chat.send(text)}
        onResend={(text) => void chat.send(text)}
      />
      <section className="sp-main" aria-label="Work area" data-screen="S28">
        {banner}
        {removeProblem ? (
          <div className="sp-banner bad ap-live-problem" role="alert" data-feature="F147">
            <p>
              <b>{removeProblem}</b>
            </p>
          </div>
        ) : null}
        {turnedAway.length ? (
          <div className="sp-banner bad ap-live-problem" role="alert" data-feature="F150">
            <p>
              <b>{plural(turnedAway.length, 'file')} not added.</b> {turnedAway.map((i) => i.name).join(', ')}: see the reason in the list, then retry or choose another.
            </p>
            <div className="ap-live-actions">
              <button type="button" className="sp-btn ghost sm" disabled={!open} data-does="Opens the file picker for PNG, JPEG or WebP images" data-feature="F143" onClick={choose}>
                Choose another
              </button>
            </div>
          </div>
        ) : null}
        <div className="sp-tool">
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>References</b>
          </span>
          <span className="sp-fill" />
          <span className="sp-crumb" role="status">
            {sending ? 'Adding ' + plural(sending, 'file') : list.length ? plural(list.length, 'reference') : 'No references yet'}
          </span>
          <button
            type="button"
            className="sp-btn ink"
            disabled={!ready || busy || !list.length || sending !== 0}
            data-does="Runs your agent on these references; it writes DESIGN.md as a draft with Inferred tokens"
            data-feature="F149"
            onClick={learn}
          >
            {list.length ? 'Learn style from ' + plural(list.length, 'reference') : 'Learn style'}
          </button>
        </div>
        <div className="sp-work">
          <div className="sp-cv int-cv" aria-label="Board: References" data-feature="F147" {...drag}>
            <div className="sp-cvt">
              References<span>{list.length ? plural(list.length, 'image') + ' in this project' : 'Added images appear here'}</span>
            </div>
            {state.at === 'loading' ? (
              <div className="ap-live-none" role="status">
                <span>Reading the references…</span>
              </div>
            ) : state.at === 'failed' ? (
              <div className="ap-live-none">
                <b role="alert">The references could not be read: {state.failure}</b>
                <Btn label="Try again" cls="ink" does="Reads the references again" feature="F147" onClick={() => void references.load()} />
              </div>
            ) : list.length ? (
              <div className="ap-live-refs">
                {list.map((r) => (
                  <figure className="sp-fr ap-live-ref" key={r.path} data-ref={r.path}>
                    <figcaption className="sp-frl">
                      <b>{r.path.slice(r.path.lastIndexOf('/') + 1)}</b>
                      <span className="r">{size(r.bytes)}</span>
                    </figcaption>
                    <div className="sp-frb">
                      <img src={referenceSrc(project.id, r.path)} alt={'Reference ' + r.name} />
                    </div>
                    <div className="ap-live-reffoot">
                      <span data-feature="F142">{plural(r.days_left, 'day')} left</span>
                      <button
                        type="button"
                        className="sp-btn ghost sm"
                        disabled={busy || sending !== 0 || removing !== null}
                        aria-label={'Remove ' + r.name}
                        data-does={'Asks to remove ' + r.name + ' from this project'}
                        data-feature="F147"
                        onClick={(e) => setAsked({ path: r.path, from: e.currentTarget })}
                      >
                        {removing === r.path ? 'Removing' : 'Remove'}
                      </button>
                    </div>
                  </figure>
                ))}
              </div>
            ) : (
              <div className="ap-live-none">
                <b>No references yet.</b>{' '}
                <span>Choose or drop screenshots of an app whose look you want.</span>
              </div>
            )}
          </div>
          <aside className="int-pan" aria-label="Reference intake" data-feature="F142">
            <div className="ph">
              <div className="a">
                <b>References</b>
                <Pill tone="mute" label={plural(list.length, 'image')} />
              </div>
              <span className="s">Kept in this project on this computer.</span>
            </div>
            <div className="int-pb ap-live-pb">
              <div className={'int-dz' + (over ? ' lit' : '')} data-feature="F144" {...drag}>
                <span className="ico">
                  <IntakeIcon name="upload" size={18} />
                </span>
                <b>{over ? 'Release to add' : 'Drop images here'}</b>
                <button type="button" className="sp-btn ghost sm" disabled={!open} data-does="Opens the system file picker for PNG, JPEG or WebP images" data-feature="F143" onClick={choose}>
                  Choose files
                </button>
                <span>{rule}</span>
                <input
                  ref={input}
                  type="file"
                  multiple
                  hidden
                  accept={REFERENCE_TYPES.join(',')}
                  aria-label="Reference images"
                  onChange={(e) => {
                    add(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>
              <button
                type="button"
                role="checkbox"
                aria-checked={consent}
                className="int-cons"
                data-does="Confirms you may use these images in this project; nothing is added without it"
                data-feature="F146"
                onClick={() => references.setConsent(!consent)}
              >
                <span className={'bx' + (consent ? ' on' : '')}>{consent ? <Icon name="check" size={11} stroke={2.4} /> : null}</span>
                <span>I may use these images here. Your own agent reads them when you learn a style.</span>
              </button>
              <div className="int-lh">
                This visit<span>{items.length ? plural(items.length, 'file') : 'empty'}</span>
              </div>
              <div className="int-fs">
                {items.map((item) => (
                  <Row key={item.key} item={item} onRetry={() => void references.retry(item.key)} onDismiss={() => references.dismiss(item.key)} />
                ))}
              </div>
              {items.length ? null : <div className="int-empty">Files you choose or drop show up here with their status.</div>}
            </div>
          </aside>
        </div>
        {asked ? (
          <ConfirmRemove
            name={asked.path.slice(asked.path.lastIndexOf('/') + 1)}
            onCancel={close}
            onRemove={() => {
              setAsked(null);
              void references.remove(asked.path);
            }}
          />
        ) : null}
      </section>
    </>
  );
}
