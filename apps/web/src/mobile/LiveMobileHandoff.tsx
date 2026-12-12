import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { FRAMEWORKS, ManifestPane } from '../delivery/LiveHandoffScreen';
import { liveBundle, type LiveBundle } from '../delivery/live-bundle';
import { DeviceIcon } from './DeviceIcon';
import { MobilePage, type MobileChrome } from './LiveMobileShell';
import { Sheet } from './T01Parts';

// T01's Hand off tab for a real project (card OD-A9): accepted revisions only, why anything else is
// left out, one manifest pinned by the Rust server, and a ready sheet before the download with a
// Retry of the same snapshot. A hand-off starts no coding agent.

const kilobytes = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');
const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's');

export function LiveMobileHandoff({
  chrome,
  projectId,
  banner,
  bundle = liveBundle(projectId, 'handoff'),
}: {
  chrome: MobileChrome;
  projectId: string;
  banner?: ReactNode;
  bundle?: LiveBundle;
}) {
  const state = useSyncExternalStore(bundle.subscribe, bundle.state, bundle.state);
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [shown, setShown] = useState<'none' | 'manifest' | 'prompt'>('none');
  useEffect(() => {
    void bundle.load();
  }, [bundle]);

  const view = state.view;
  const items = view?.items ?? [];
  const accepted = items.filter((i) => i.accepted_n !== null);
  const manifest = view?.manifest ?? null;
  const last = view?.last_export ?? null;
  const stale = last && last.changed.length > 0 && manifest && manifest.manifest_id !== state.refinalized;
  const ticked = manifest?.artifacts.length ?? 0;
  const bytes = view?.files.reduce((sum, f) => sum + f.bytes, 0) ?? 0;
  const framework = FRAMEWORKS.find(([id]) => id === state.framework)![1];

  return (
    <>
      <MobilePage chrome={chrome}>
        <div className="mod-pb ap-t01-scroll" data-handoff>
          {banner}
          <h3>Hand off</h3>
          <div className="sub">
            <DeviceIcon name="lock" size={18} />
            <span>Only accepted revisions. No local agent runs.</span>
          </div>
          {stale ? (
            <div className="ap-mod-callout ap-t01-row" role="status" data-stale>
              <span className="ap-t01-grow">
                <b>
                  {last.changed.join(', ')} changed after manifest {last.manifest_id} was exported.
                </b>{' '}
                {last.manifest_id} stays as exported.
              </span>
              <button type="button" className="mod-chb" data-does="Makes a new fixed manifest from the accepted revisions as they are now; changes no revision" data-feature="F271" onClick={() => void bundle.refinalize()}>
                Re-finalize
              </button>
            </div>
          ) : null}
          {state.problem ? (
            <div className="ap-mod-callout ap-t01-row" role="alert">
              <span className="ap-t01-grow">
                <b>{state.at === 'failed' ? 'The hand-off could not be read.' : 'Nothing was handed off.'}</b> {state.problem}
              </span>
              <button type="button" className="mod-chb" data-does="Reads the project again" data-feature="F261" onClick={() => void bundle.load()}>
                Try again
              </button>
            </div>
          ) : null}
          {state.notice && !state.problem ? (
            <div className="ap-mod-callout" role="status">
              <span>{state.notice}</span>
            </div>
          ) : null}
          {!view ? (
            state.at === 'loading' ? (
              <p className="sub" role="status">
                Reading the accepted revisions…
              </p>
            ) : null
          ) : (
            <>
              <div className="mod-pl mod-r" data-feature="F262">
                {items.length ? null : (
                  <p className="sub">Nothing to hand off yet. Draw a page, then accept it in Review.</p>
                )}
                {items.map((item) => {
                  const off = item.accepted_n === null;
                  const rev = off ? '' : 'r' + item.accepted_n;
                  return (
                    <div key={item.id} className={'mod-ck2' + (off ? ' off' : '')}>
                      <button
                        type="button"
                        className="go"
                        role="checkbox"
                        data-item={item.id}
                        aria-checked={item.selected}
                        aria-disabled={off || undefined}
                        disabled={off}
                        data-does={off ? 'Cannot be ticked. ' + (item.left_out ?? 'Nothing is accepted yet.') : (item.selected ? 'Removes ' : 'Adds ') + item.name + ' ' + rev + (item.selected ? ' from' : ' to') + ' the hand-off'}
                        data-feature={off ? 'F263' : 'F262'}
                        onClick={() => void bundle.toggle(item.id)}
                      >
                        <span className={'bx' + (item.selected ? ' on' : '')}>{item.selected ? <DeviceIcon name="check" size={16} stroke={3} /> : null}</span>
                        <span className="tx">
                          {item.name}
                          <small>
                            {off ? (item.left_out ?? 'Nothing is accepted yet.') : rev + ' · accepted'}
                            {!off && item.left_out ? ' · ' + item.left_out : ''}
                          </small>
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="ap-t01-row">
                <button type="button" className="mod-chb" data-does="Ticks every accepted revision" data-feature="F263" onClick={() => void bundle.selectAll()}>
                  Select all accepted
                </button>
                <button type="button" className="mod-chb" data-does="Unticks everything" data-feature="F263" onClick={() => void bundle.clear()}>
                  Clear
                </button>
              </div>
              <div className="mod-bun">
                <span className="k">Code framework</span>
                <div className="ap-t01-row" role="group" aria-label="Code framework">
                  {FRAMEWORKS.map(([id, name]) => (
                    <button key={id} type="button" className="mod-chb" aria-pressed={state.framework === id} data-does={'Writes the guide for ' + name} data-feature="F267" onClick={() => void bundle.setFramework(id)}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mod-bun">
                <span className="k">Bundle contents</span>
                {view.files.length ? (
                  <div className="fl2">
                    {view.files.map((f) => (
                      <span key={f.path}>{f.path}</span>
                    ))}
                  </div>
                ) : null}
                <span>{manifest ? 'Manifest ' + manifest.manifest_id + ' pins these files. It does not follow later edits. It is not a runnable app.' : accepted.length ? 'No manifest yet. Tick an accepted revision.' : 'Only accepted revisions can be handed off. Accept a page in Review first.'}</span>
              </div>
              {manifest ? (
                <div className="mod-tg" role="group" aria-label="Details">
                  <button type="button" aria-pressed={shown === 'manifest'} data-does="Shows the manifest: files, revisions, sha256 and what is left out" data-feature="F264" onClick={() => setShown((v) => (v === 'manifest' ? 'none' : 'manifest'))}>
                    Manifest
                  </button>
                  <button type="button" aria-pressed={shown === 'prompt'} data-does="Shows the text a coding agent is given" data-feature="F264" onClick={() => setShown((v) => (v === 'prompt' ? 'none' : 'prompt'))}>
                    Agent prompt
                  </button>
                </div>
              ) : null}
              {manifest && shown === 'manifest' ? (
                <div className="ap-t01-manifest" data-manifest={manifest.manifest_id}>
                  <ManifestPane manifest={manifest} />
                </div>
              ) : null}
              {manifest && shown === 'prompt' ? (
                <pre className="ap-live-source" aria-label="Agent prompt">
                  {view.prompt}
                </pre>
              ) : null}
              <button
                type="button"
                className="mod-b plain"
                data-does="Opens the export of the accepted planning files and DESIGN.md. A hand-off does not replace it"
                data-feature="F272"
                onClick={() => navigate('/p/' + encodeURIComponent(projectId) + '/spec/export')}
              >
                Whole-spec export (S25)
              </button>
            </>
          )}
        </div>
        <div className="mod-bar2">
          <button
            type="button"
            className="mod-b ink grow"
            disabled={!manifest || state.busy}
            data-does="Shows the fixed snapshot of the ticked revisions, ready to download or copy; it does not start a coding agent"
            data-feature="F351"
            onClick={() => setReady(true)}
          >
            <DeviceIcon name="download" size={18} />
            Prepare download · {plural(ticked, 'file')}
          </button>
        </div>
      </MobilePage>
      {ready && manifest ? (
        <Sheet label="Bundle ready" feature="F351" onClose={() => setReady(false)}>
          <div className="mod-sheadrow">
            <span className="mod-okb">
              <DeviceIcon name="check" size={22} stroke={2.4} />
            </span>
            <div>
              <h4>Bundle ready</h4>
              <span className="sm">
                {manifest.manifest_id} · {plural(ticked, 'accepted file')} · {framework} · {kilobytes(bytes)}
              </span>
            </div>
          </div>
          <div className="mod-kvs">
            <span>Spec</span>
            <b>{manifest.spec_rev}</b>
            {manifest.artifacts.map((a) => (
              <div key={a.artifact_id} className="ap-kv-pair">
                <span>{a.name}</span>
                <b>{a.revision_label}</b>
              </div>
            ))}
          </div>
          <p className="sm">Pinned to these revisions. Later edits do not change this bundle.</p>
          {state.problem ? (
            <div className="ap-mod-callout ap-t01-row" role="alert">
              <span className="ap-t01-grow">{state.problem}</span>
              <button type="button" className="mod-chb" data-does="Tries the download of the same snapshot again" data-feature="F351" onClick={() => void bundle.download()}>
                Retry
              </button>
            </div>
          ) : state.notice ? (
            <div className="ap-mod-callout" role="status">
              <span>{state.notice}</span>
            </div>
          ) : null}
          <div className="btns">
            <button type="button" className="mod-b ink grow" disabled={state.busy} data-does="Saves a zip of the accepted files, the manifest and the guide to this device; the server records the export" data-feature="F266" onClick={() => void bundle.download()}>
              <DeviceIcon name="download" size={18} />
              Download zip
            </button>
          </div>
          <div className="btns">
            <button type="button" className="mod-b ghost grow" disabled={state.busy} data-does="Copies the guide, the manifest id and the accepted files as one text; the server records it" data-feature="F267" onClick={() => void bundle.copy()}>
              {state.copied === manifest.manifest_id ? 'Copied' : 'Copy for a coding agent'}
            </button>
            <button type="button" className="mod-b plain" data-does="Closes the sheet; the manifest stays as it is" data-feature="F353" onClick={() => setReady(false)}>
              Close
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
