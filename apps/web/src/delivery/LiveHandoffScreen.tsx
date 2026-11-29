import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { BundleItem, HandoffFramework, Manifest } from '@spekin/contracts';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { liveBundle, type LiveBundle } from './live-bundle';

// S34 Coding hand-off of a real project (card OD-A6): the accepted frames and DESIGN.md, the
// manifest the Rust server makes of the ticked ones, the zip and the text for a coding agent. A
// draft or take is listed with the reason and cannot be ticked. Sample mode never draws this.

export const FRAMEWORKS: [HandoffFramework, string][] = [
  ['react', 'React'],
  ['vue', 'Vue.js'],
  ['svelte', 'Svelte'],
  ['next', 'Next.js'],
  ['js', 'JavaScript'],
];
type Filter = 'All' | 'Accepted' | 'Not ready';
type Tab = 'Manifest' | 'Files' | 'Agent prompt';
const TABS: Tab[] = ['Manifest', 'Files', 'Agent prompt'];

const kilobytes = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');
const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's');

function Row({ item, onToggle }: { item: BundleItem; onToggle: () => void }) {
  const off = item.accepted_n === null;
  const rev = off ? '' : 'r' + item.accepted_n;
  const does = off
    ? 'Cannot be ticked. ' + (item.left_out ?? 'Nothing is accepted yet.')
    : (item.selected ? 'Removes ' : 'Adds ') + item.name + ' ' + rev + (item.selected ? ' from' : ' to') + ' the hand-off; the manifest updates at once';
  return (
    <button
      type="button"
      role="checkbox"
      className="del-it"
      data-item={item.id}
      aria-checked={item.selected}
      aria-disabled={off ? true : undefined}
      data-does={does}
      data-feature={off ? 'F263' : 'F262'}
      onClick={off ? undefined : onToggle}
    >
      <span className="del-bx">{item.selected ? <Icon name="check" size={11} stroke={3} /> : off ? <Icon name="lock" size={10} stroke={2} /> : null}</span>
      <span className="del-th">
        <Icon name={item.kind === 'design' ? 'doc' : 'frame'} size={20} stroke={1.5} />
      </span>
      <span className="t">
        <b>
          {item.name}
          {rev ? <i>{rev}</i> : null}
        </b>
        {item.bytes === null ? null : <span>{kilobytes(item.bytes)}</span>}
        {item.left_out ? (
          <span className="why">
            <Icon name="alert" size={12} />
            {item.left_out}
          </span>
        ) : null}
      </span>
      <span className="s">
        <Pill tone={off ? 'warn' : 'ok'} label={off ? (item.kind === 'take' ? 'Take' : 'Draft') : 'Accepted ' + rev} />
      </span>
    </button>
  );
}

export function ManifestPane({ manifest }: { manifest: Manifest }) {
  return (
    <>
      <table className="sp-tbl del-mt" data-feature="F264">
        <thead>
          <tr>
            <th>File</th>
            <th>Rev</th>
            <th>sha256</th>
          </tr>
        </thead>
        <tbody>
          {manifest.artifacts.map((a) => (
            <tr key={a.artifact_id}>
              <td>{a.name}</td>
              <td>
                <code>{a.revision_label}</code>
              </td>
              <td>
                <code className="ap-live-sha">{a.sha256}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {manifest.assets?.length ? (
        <div data-linked data-feature="F264">
          <div className="del-sub">
            Linked files<span>{plural(manifest.assets.length, 'file')}, as the project folder has them</span>
          </div>
          <table className="sp-tbl del-mt">
            <thead>
              <tr>
                <th>File</th>
                <th>Used by</th>
                <th>sha256</th>
              </tr>
            </thead>
            <tbody>
              {manifest.assets.map((a) => (
                <tr key={a.name}>
                  <td className="ap-live-path">{a.name}</td>
                  <td className="ap-live-path">{a.used_by.join(', ')}</td>
                  <td>
                    <code className="ap-live-sha">{a.sha256}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {manifest.unbundled?.length ? (
        <div data-unbundled data-feature="F264">
          <div className="del-sub">
            Not in the zip<span>{plural(manifest.unbundled.length, 'link')}</span>
          </div>
          <ul className="ap-live-leftout">
            {manifest.unbundled.map((l) => (
              <li key={l.reason + l.url} title={'Used by ' + l.used_by.join(', ')}>
                {l.label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="del-sub">
        Left out<span>{plural(manifest.exclusions.length, 'item')}</span>
      </div>
      <ul className="ap-live-leftout" data-left-out>
        {manifest.exclusions.map((e) => (
          <li key={e.artifact_id + e.revision_label}>
            <b>
              {e.name} · {e.revision_label}
            </b>{' '}
            {e.reason}
          </li>
        ))}
        {manifest.exclusions.length ? null : <li>Nothing is left out.</li>}
      </ul>
      <div className="del-sub">Inputs</div>
      <div className="del-chips" data-inputs>
        {manifest.required_inputs.map((i) => (
          <span key={i.name} className={'del-chip' + (i.status === 'missing' ? ' warn' : '')}>
            {i.label}
          </span>
        ))}
      </div>
    </>
  );
}

export function LiveHandoffScreen({
  projectId,
  banner,
  bundle = liveBundle(projectId, 'handoff'),
}: {
  projectId: string;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
  bundle?: LiveBundle;
}) {
  const state = useSyncExternalStore(bundle.subscribe, bundle.state, bundle.state);
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('All');
  const [tab, setTab] = useState<Tab>('Manifest');
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    void bundle.load();
  }, [bundle]);

  const base = '/p/' + encodeURIComponent(projectId) + '/';
  const view = state.view;
  const items = view?.items ?? [];
  const accepted = items.filter((i) => i.accepted_n !== null);
  const notReady = items.filter((i) => i.accepted_n === null);
  const manifest = view?.manifest ?? null;
  const last = view?.last_export ?? null;
  const stale = last && last.changed.length > 0 && manifest && manifest.manifest_id !== state.refinalized;
  const ticked = manifest?.artifacts.length ?? 0;
  const framework = FRAMEWORKS.find(([id]) => id === state.framework)![1];
  const off = !manifest || state.busy;
  const bytes = view?.files.reduce((sum, f) => sum + f.bytes, 0) ?? 0;

  const copy = async () => {
    const id = manifest?.manifest_id;
    if (id && (await bundle.copy())) {
      setTab('Agent prompt');
      setToast(id);
    }
  };

  return (
    <section className="sp-main ap-live-bundle" aria-label="Work area" data-screen="S34">
      {banner}
      {stale ? (
        <div className="sp-banner warn" role="status" data-feature="F271" data-stale>
          <Icon name="alert" size={16} />
          <p>
            <b>
              {last.changed.join(', ')} changed after manifest {last.manifest_id} was exported.
            </b>{' '}
            {last.manifest_id} stays as exported; the accepted revisions now make another manifest.
          </p>
          <Btn label="Re-finalize" sm cls="ink" does="Makes a new fixed manifest from the accepted revisions as they are now; changes no revision" feature="F271" onClick={() => void bundle.refinalize()} />
        </div>
      ) : null}
      {state.problem ? (
        <div className="sp-banner bad ap-live-problem" role="alert">
          <p>
            <b>{state.at === 'failed' ? 'The hand-off could not be read.' : 'Nothing was handed off.'}</b> {state.problem}
          </p>
          <Btn label="Try again" sm does="Reads the project again" feature="F261" onClick={() => void bundle.load()} />
        </div>
      ) : null}
      {state.notice && !state.problem ? (
        <div className="sp-banner" role="status">
          <p>{state.notice}</p>
        </div>
      ) : null}
      <div className="sp-tool">
        <span className="sp-crumb">
          Design
          <Icon name="chevR" size={12} />
          <b>Coding hand-off</b>
        </span>
        <span className="del-chip">
          <Icon name="lock" size={12} />
          Accepted revisions only
        </span>
        <span className="sp-fill" />
        <Btn label="Back to frames" sm does="Returns to the Design frames of this project" feature="F104" onClick={() => navigate(base + 'design')} />
        <Btn label="Whole-spec export (S25)" sm icon="doc" does="Opens the export of the accepted planning files and DESIGN.md. A hand-off does not replace it" feature="F272" onClick={() => navigate(base + 'spec/export')} />
      </div>

      {!view ? (
        state.at === 'loading' ? (
          <p className="ap-live-wait" role="status">
            Reading the accepted revisions…
          </p>
        ) : null
      ) : (
        <div className="del-body">
          <section className="del-left del-col" aria-label="Select revisions" data-feature="F262">
            <div className="del-h">
              <h3>Select revisions</h3>
              <span className="n">{items.length}</span>
              <span className="sp-fill" />
              <div className="sp-seg" role="group" aria-label="Filter">
                {(
                  [
                    ['All', items.length, 'every item'],
                    ['Accepted', accepted.length, 'only accepted revisions'],
                    ['Not ready', notReady.length, 'drafts and takes'],
                  ] as const
                ).map(([name, n, what]) => (
                  <button key={name} type="button" aria-pressed={filter === name} data-does={'Shows ' + what} data-feature="F263" onClick={() => setFilter(name)}>
                    {name} {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="del-list">
              {items.length ? null : (
                <p className="ap-live-state">
                  <b>Nothing to hand off yet.</b> Draw a page on the Design stage, then accept it in Compare.
                </p>
              )}
              {filter !== 'Not ready' && accepted.length ? (
                <>
                  <div className="del-sub">
                    Accepted revisions<span>{accepted.length} can be handed off</span>
                  </div>
                  {accepted.map((item) => (
                    <Row key={item.id} item={item} onToggle={() => void bundle.toggle(item.id)} />
                  ))}
                </>
              ) : null}
              {filter !== 'Accepted' && notReady.length ? (
                <>
                  <div className="del-sub">
                    Not ready<span>greyed, with the reason</span>
                  </div>
                  {notReady.map((item) => (
                    <Row key={item.id} item={item} onToggle={() => {}} />
                  ))}
                </>
              ) : null}
            </div>
            <div className="del-lf">
              <span>
                {ticked} of {accepted.length} accepted ticked
              </span>
              <span className="sp-fill" />
              <Btn label="Select all accepted" sm does="Ticks every accepted revision" feature="F263" onClick={() => void bundle.selectAll()} />
              <Btn label="Clear" sm cls="plain" does="Unticks everything" feature="F263" onClick={() => void bundle.clear()} />
            </div>
          </section>

          <section className="del-right del-col" aria-label="Hand-off bundle" data-feature="F264">
            <div className="del-rt">
              <div className="tabs" role="tablist" aria-label="Bundle views">
                {TABS.map((name) => (
                  <button key={name} type="button" role="tab" aria-selected={tab === name} data-does={'Shows the ' + name.toLowerCase() + ' of the hand-off'} data-feature="F264" onClick={() => setTab(name)}>
                    {name}
                  </button>
                ))}
              </div>
              <span className="sp-fill" />
              {manifest ? (
                <span className="del-chip" data-manifest={manifest.manifest_id}>
                  Manifest <b>{manifest.manifest_id}</b> · spec {manifest.spec_rev}
                </span>
              ) : null}
            </div>
            <div className="del-rb">
              <div className="del-meta">
                <span className="del-fwl">Code framework</span>
                <div className="sp-seg" role="group" aria-label="Code framework" data-feature="F267">
                  {FRAMEWORKS.map(([id, name]) => (
                    <button key={id} type="button" aria-pressed={state.framework === id} data-does={'Writes the guide for ' + name} data-feature="F267" onClick={() => void bundle.setFramework(id)}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              {!manifest ? (
                <p className="ap-live-state">
                  <b>No manifest yet.</b> {accepted.length ? 'Tick an accepted revision.' : 'Only accepted revisions can be handed off. Accept a page in Compare first.'}
                </p>
              ) : tab === 'Manifest' ? (
                <ManifestPane manifest={manifest} />
              ) : tab === 'Files' ? (
                <div className="del-tree" aria-label="Files in the zip" data-feature="F266">
                  {view.files.map((f) => (
                    <div key={f.path}>
                      <Icon name="doc" size={13} />
                      <b>{f.path}</b>
                      <span>{kilobytes(f.bytes)}</span>
                      <span title={f.sha256}>{f.sha256.slice(0, 8)}…</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="ap-live-source" aria-label="Agent prompt">
                  {view.prompt}
                </pre>
              )}
            </div>
            <div className="del-act">
              <div className="sum">
                <b>{manifest ? plural(ticked, 'accepted file') + ' · guide · ' + framework : 'Nothing ticked'}</b>
                <span>
                  {manifest ? kilobytes(bytes) + ' in the zip' : 'Off until an accepted revision is ticked'}
                  {last ? ' · last exported ' + last.manifest_id : ''}
                </span>
              </div>
              <button type="button" className="sp-btn ink" disabled={off} data-does="Saves a zip of the accepted files, the manifest and the guide; the server records the export" data-feature="F266" onClick={() => void bundle.download()}>
                Download zip
              </button>
              <button type="button" className="sp-btn ghost" disabled={off} data-does="Copies the guide, the manifest id and the accepted files as one text; the server records it" data-feature="F267" onClick={() => void copy()}>
                {state.copied && state.copied === manifest?.manifest_id ? 'Copied' : 'Copy for a coding agent'}
              </button>
            </div>
          </section>
          {toast ? (
            <div className="del-toast" role="status" data-feature="F268">
              <span className="ok">
                <Icon name="check" size={15} stroke={2.5} />
              </span>
              <div>
                <b>Copied for your coding agent</b>
                <p>
                  Manifest {toast} · {framework}.
                </p>
              </div>
              <button type="button" className="sp-ibtn" aria-label="Dismiss" data-does="Dismisses the toast; the clipboard keeps the text" data-feature="F268" onClick={() => setToast(null)}>
                <Icon name="x" size={14} />
              </button>
              <div className="row">Paste it into any coding agent, then say what to build.</div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
