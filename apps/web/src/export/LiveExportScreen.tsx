import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { liveBundle, type LiveBundle } from '../delivery/live-bundle';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';

// S25 Export of a real project (card OD-A6): the accepted planning files and DESIGN.md as a zip of
// Markdown with its own manifest, made by the Rust server. Drafts stay behind and are listed.
// Sample mode never draws this.

const kilobytes = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');

export function LiveExportScreen({
  projectId,
  banner,
  bundle = liveBundle(projectId, 'export'),
}: {
  projectId: string;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
  bundle?: LiveBundle;
}) {
  const state = useSyncExternalStore(bundle.subscribe, bundle.state, bundle.state);
  const navigate = useNavigate();
  useEffect(() => {
    void bundle.load();
  }, [bundle]);

  const base = '/p/' + encodeURIComponent(projectId) + '/';
  const view = state.view;
  const manifest = view?.manifest ?? null;
  const last = view?.last_export ?? null;
  const leftOut = view?.items.filter((i) => i.left_out || i.accepted_n === null) ?? [];

  return (
    <section className="sp-main ap-live-bundle" aria-label="Work area" data-screen="S25">
      {banner}
      {state.problem ? (
        <div className="sp-banner bad ap-live-problem" role="alert">
          <p>
            <b>{state.at === 'failed' ? 'The export could not be read.' : 'Nothing was exported.'}</b> {state.problem}
          </p>
          <Btn label="Try again" sm does="Reads the project again" feature="F521" onClick={() => void bundle.load()} />
        </div>
      ) : null}
      {state.notice && !state.problem ? (
        <div className="sp-banner" role="status">
          <p>{state.notice}</p>
        </div>
      ) : null}
      {last && last.changed.length && manifest ? (
        <div className="sp-banner warn" role="status" data-stale>
          <Icon name="alert" size={16} />
          <p>
            <b>
              {last.changed.join(', ')} changed after manifest {last.manifest_id} was exported.
            </b>{' '}
            Export again to take the new revisions.
          </p>
        </div>
      ) : null}
      <div className="sp-tool">
        <span className="sp-crumb">
          Specification
          <Icon name="chevR" size={12} />
          <b>Export</b>
        </span>
        <span className="sp-fill" />
        <Btn label="Back to the specification" sm cls="plain" does="Closes the export without building anything" feature="F521" onClick={() => navigate(base + 'spec?artifact=spec')} />
        <Btn label="Hand off" sm icon="download" does="Opens the coding hand-off of the accepted frames, which is different from export" feature="F104" onClick={() => navigate(base + 'design?artifact=handoff')} />
      </div>

      {!view ? (
        state.at === 'loading' ? (
          <p className="ap-live-wait" role="status">
            Reading the accepted revisions…
          </p>
        ) : null
      ) : (
        <div className="sp-work">
          <div className="gpd-form">
            <h3>Export project</h3>
            <div className="gpd-card" data-feature="F522">
              <h3>
                Scope<span>accepted only</span>
              </h3>
              <div className="gpd-actions">
                {view.items
                  .filter((i) => i.accepted_n !== null)
                  .map((i) => (
                    <Pill key={i.id} tone="ok" label={i.name + ' r' + i.accepted_n} />
                  ))}
                {manifest ? null : <Pill tone="mute" label="Nothing accepted yet" />}
              </div>
              <div className="ap-live-state">Only accepted revisions leave Spekin. Drafts are left out and listed here.</div>
            </div>
            {leftOut.length ? (
              <div className="gpd-card" data-feature="F527" data-left-out>
                <h3>
                  Left out<span>{leftOut.length}</span>
                </h3>
                <ul className="ap-live-leftout">
                  {leftOut.map((i) => (
                    <li key={i.id}>
                      <b>{i.name}</b> {i.left_out ?? 'Not written yet.'}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <span className="sp-fill" />
            <div className="gpd-actions">
              <button
                type="button"
                className="sp-btn ink"
                disabled={!manifest || state.busy}
                data-does="Saves a zip of the accepted Markdown files with their manifest; the server records the export"
                data-feature="F528"
                onClick={() => void bundle.download()}
              >
                Export Markdown (zip)
              </button>
              {manifest ? null : <Btn label="Go to Planning" does="Opens the Planning stage, where drafts are written and accepted" feature="F102" onClick={() => navigate(base + 'planning')} />}
            </div>
          </div>
          <div className="gpd-pv">
            {manifest ? (
              <>
                <div className="gpd-head">
                  <div className="t">
                    <h3>Preview · what the zip will contain</h3>
                    <p data-manifest={manifest.manifest_id}>
                      Manifest {manifest.manifest_id} · {view.files.length} files · spec {manifest.spec_rev}
                    </p>
                  </div>
                </div>
                <div className="gpd-tree" data-feature="F523">
                  {view.files.map((f) => (
                    <div key={f.path} className="gpd-tr" title={'sha256 ' + f.sha256}>
                      <Icon name="doc" size={14} />
                      {f.path}
                      <span className="sz">
                        {kilobytes(f.bytes)} · {f.sha256.slice(0, 8)}…
                      </span>
                    </div>
                  ))}
                </div>
                <div className="del-chips" data-inputs>
                  {manifest.required_inputs.map((i) => (
                    <span key={i.name} className={'del-chip' + (i.status === 'missing' ? ' warn' : '')}>
                      {i.label}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <p className="ap-live-state">
                <b>Nothing to export yet.</b> Accept a planning file or DESIGN.md first.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
