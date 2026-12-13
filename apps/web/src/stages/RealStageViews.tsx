import type { ReactNode } from 'react';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import type { PillTone } from '../data/source';

// S60 Live stages 04 to 08 for real projects (F636 to F647).
// Pure presentational views mirroring docs/design/spekin-canvas/boards-real.mjs (classes in real.css).

export interface StageCheckRow {
  name: string;
  tone: 'ok' | 'bad' | 'warn' | 'ring';
  kindLane: string;
  outcome: string;
  log?: string;
}

export interface StageContractRow {
  id: string;
  title: string;
  statusLabel: string;
  tone: PillTone;
  checkCount: number;
  evidenceText: string;
  checks?: StageCheckRow[];
  failedLog?: string;
  failedLogLabel?: string;
}

export interface StageGateBanner {
  passed: boolean;
  reasonCount: number;
  detail: string;
}

export function StageHead({
  title,
  pillTone,
  pillLabel,
  subtitle,
  actions,
}: {
  title: string;
  pillTone: PillTone;
  pillLabel: string;
  subtitle: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="rea-h" data-feature="F637">
      <div className="rea-ht">
        <h2>{title}</h2>
        <Pill tone={pillTone} label={pillLabel} />
      </div>
      <p>{subtitle}</p>
      {actions !== undefined ? actions : null}
    </div>
  );
}

export function ContractsTable({
  ariaLabel,
  rows,
  expandedId,
  onToggle,
  onOpenFullLog,
  onAskAgentFix,
  onRunContract,
  runningId,
}: {
  ariaLabel: string;
  rows: StageContractRow[];
  expandedId: string | null;
  onToggle: (id: string) => void;
  onOpenFullLog?: (row: StageContractRow) => void;
  onAskAgentFix?: (row: StageContractRow) => void;
  onRunContract?: (id: string) => void;
  runningId?: string | null;
}) {
  const noop = () => undefined;
  return (
    <div className="rea-tbl" role="table" aria-label={ariaLabel} data-feature="F638">
      <div className="rea-thd" role="row">
        <span>Contract</span>
        <span>What it promises</span>
        <span>Checks</span>
        <span>Status</span>
        <span>Latest evidence</span>
      </div>
      {rows.map((row) => {
        const open = expandedId === row.id;
        return (
          <div key={row.id} style={{ display: 'contents' }}>
            <div className={'rea-crow' + (open ? ' open' : '')} role="row">
              <button
                type="button"
                className="rea-cid"
                aria-expanded={open}
                data-does={`${open ? 'Folds' : 'Unfolds'} ${row.id}: its checks, their owner lane and the latest evidence with its log`}
                data-feature="F638"
                onClick={() => onToggle(row.id)}
              >
                <Icon name={open ? 'down' : 'chevR'} size={14} />
                <b>{row.id}</b>
              </button>
              <span className="rea-ct">{row.title}</span>
              <span className="rea-cn">{row.checkCount} checks</span>
              <Pill tone={row.tone} label={row.statusLabel} />
              <span className="rea-cev">{row.evidenceText}</span>
            </div>
            {open ? (
              <div className="rea-checks" data-feature="F639">
                {(row.checks ?? []).map((chk) => (
                  <div className="rea-chk" key={chk.name}>
                    <span className={'dot ' + chk.tone} />
                    <code>{chk.name}</code>
                    <em>{chk.kindLane}</em>
                    <span>{chk.outcome}</span>
                  </div>
                ))}
                {row.failedLog ? (
                  <pre className="rea-log" aria-label={row.failedLogLabel ?? 'Log of the failed check, last 4 lines'}>
                    {row.failedLog}
                  </pre>
                ) : null}
                <div className="rea-acts">
                  <Btn
                    label="Open full log"
                    sm
                    icon="doc"
                    does="Opens the whole log of this run (kept up to 256 KB) in a side panel"
                    feature="F639"
                    onClick={() => (onOpenFullLog ? onOpenFullLog(row) : noop())}
                  />
                  <Btn
                    label="Ask the agent to fix it"
                    sm
                    icon="spark"
                    does="Puts the failed check and its log into this stage’s chat as context; nothing runs until you send"
                    feature="F639"
                    onClick={() => (onAskAgentFix ? onAskAgentFix(row) : noop())}
                  />
                  {runningId === row.id ? (
                    <button
                      type="button"
                      className="sp-btn ghost sm"
                      disabled
                      data-does={`Running the checks of ${row.id} on the current commit`}
                      data-feature="F640"
                    >
                      Running {row.id}…
                    </button>
                  ) : (
                    <Btn
                      label={`Run ${row.id} again`}
                      sm
                      does={`Asks your agent to run the checks of ${row.id} on the current commit; the result is stored as new evidence`}
                      feature="F640"
                      onClick={() => (onRunContract ? onRunContract(row.id) : noop())}
                    />
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function StageGateStrip({ gate }: { gate: StageGateBanner }) {
  return (
    <div className="rea-gate" role="status" data-feature="F641">
      <Icon name="alert" size={16} />
      <div>
        <b>{gate.passed ? 'Stage gate: passed.' : 'Stage gate: not passed.'}</b>{' '}
        {gate.passed ? null : `${gate.reasonCount} ${gate.reasonCount === 1 ? 'reason' : 'reasons'}. `}
        <span>{gate.detail}</span>
      </div>
    </div>
  );
}

export function SkeletonLines() {
  return (
    <div className="rea-skl" aria-hidden="true">
      {[78, 64, 70, 52].map((w) => (
        <i key={w} style={{ width: w + '%' }} />
      ))}
    </div>
  );
}

export function ContractsStatesShowcase({
  onOpenBreakdown,
  onTryAgain,
}: {
  onOpenBreakdown?: () => void;
  onTryAgain?: () => void;
}) {
  return (
    <div className="rea-cols3">
      <div className="rea-scard" data-feature="F642">
        <span className="rea-sk">Empty</span>
        <h3>No Backend contracts yet</h3>
        <p>Contracts are written when you accept a ticket in Specification. 2 tickets wait for your answer in the breakdown proposal.</p>
        <Btn
          label="Open the breakdown"
          sm
          cls="ink"
          does="Opens the ticket breakdown proposal in Specification; accepting it writes the tickets and their contracts"
          feature="F642"
          onClick={onOpenBreakdown ?? (() => undefined)}
        />
        <p className="rea-fine">A project with nothing saved says instead: “Nothing saved in Spekin yet: plan it, or link its folder.”</p>
      </div>
      <div className="rea-scard" data-feature="F642" aria-busy="true">
        <span className="rea-sk">Loading</span>
        <h3>Reading contracts…</h3>
        <SkeletonLines />
        <p className="rea-fine">Shown after 300 ms; rows replace it in place. The stage bar keeps its last status meanwhile.</p>
      </div>
      <div className="rea-scard" data-feature="F642" role="alert">
        <span className="rea-sk">Error</span>
        <h3>Could not read the contracts</h3>
        <p>The Spekin server answered 503. Nothing was changed; your evidence is kept.</p>
        <Btn
          label="Try again"
          sm
          icon="history"
          does="Reads the contracts again (GET /api/projects/{id}/contracts)"
          feature="F642"
          onClick={onTryAgain ?? (() => undefined)}
        />
        <p className="rea-fine">After 3 failed tries: “Spekin’s server is not answering. Is it running?” with the same button.</p>
      </div>
    </div>
  );
}

export type SiteCheckState = 'up' | 'slow' | 'down' | 'maint' | 'checking';

export function SiteStatusValue({
  state,
  detail,
  sub,
}: {
  state: SiteCheckState;
  detail?: string;
  sub?: string;
}) {
  if (state === 'checking') {
    return (
      <>
        <b>
          <span className="rea-spin" aria-hidden="true" />
          Checking…
        </b>
        <em>{sub ?? 'one request, at most 10 s'}</em>
      </>
    );
  }
  if (state === 'up') {
    return (
      <>
        <b>
          <Pill tone="ok" label="Up" /> {detail ?? '182 ms'}
        </b>
        <em>{sub ?? 'checked just now, when this tab opened'}</em>
      </>
    );
  }
  if (state === 'slow') {
    return (
      <>
        <b>
          <Pill tone="warn" label="Slow" /> {detail ?? '2.9 s'}
        </b>
        <em>{sub ?? 'answered, but over 2 s · checked just now'}</em>
      </>
    );
  }
  if (state === 'down') {
    return (
      <>
        <b>
          <Pill tone="bad" label="Down" /> {detail ?? 'no answer in 10 s'}
        </b>
        <em>{sub ?? 'checked just now · last up 13 Dec, 08:20'}</em>
      </>
    );
  }
  return (
    <>
      <b>
        <span className="pill inf">Planned maintenance</span>
      </b>
      <em>{sub ?? 'set by you until 14 Dec, 06:00 · the check says Down'}</em>
    </>
  );
}

export interface ReleaseRow {
  version: string;
  dateCommit: string;
  notes: string;
}

export interface DeploymentSummaryProps {
  hostLabel: string;
  siteState: SiteCheckState;
  siteDetail?: string;
  siteSub?: string;
  version: string;
  versionSub: string;
  mergesText: string;
  mergesSub: string;
  linked: boolean;
  folderText: string;
  /** A linked folder's path: shown with an ellipsis and the whole path as a tooltip. */
  folderPath?: string;
  folderSub: string;
  folderMissing?: boolean;
  onCheckNow?: () => void;
  onSetStatus?: () => void;
  onCommit?: () => void;
  onPush?: () => void;
  onLinkFolder?: () => void;
}

export function DeploymentSummaryCard(props: DeploymentSummaryProps) {
  return (
    <div className="rea-sum" role="region" aria-label="Deployment status" data-feature="F643">
      <div className="rea-sumh">
        <b>Status</b>
        <span>{props.hostLabel}</span>
      </div>
      <div className="rea-sumg">
        <div className="rea-kv">
          <span>Live site</span>
          <SiteStatusValue state={props.siteState} detail={props.siteDetail} sub={props.siteSub} />
        </div>
        <div className="rea-kv">
          <span>Deployed version</span>
          <b>{props.version}</b>
          <em>{props.versionSub}</em>
        </div>
        <div className="rea-kv">
          <span>On main, not released</span>
          <b>{props.mergesText}</b>
          <em>{props.mergesSub}</em>
        </div>
        <div className="rea-kv">
          <span>{props.linked ? 'Linked folder' : 'Folder'}</span>
          {props.folderPath ? (
            // The folder path ends in an ellipsis with the whole path as a tooltip, as in the top bar (Aside re-test, 14 Dec).
            <b className="rea-path-b">
              <code className="rea-path" title={props.folderPath}>
                {props.folderPath}
              </code>
            </b>
          ) : (
            <b>{props.folderText}</b>
          )}
          <em>{props.folderSub}</em>
        </div>
      </div>
      <div className="rea-acts">
        <Btn
          label="Check now"
          sm
          icon="globe"
          does="Checks the live site once more (one request, 10 s): up, slow (over 2 s) or down"
          feature="F643"
          onClick={props.onCheckNow ?? (() => undefined)}
        />
        <Btn
          label="Set status…"
          sm
          does="Opens the manual status: Planned maintenance with an end time and a note; it shows as an override until you clear it"
          feature="F644"
          onClick={props.onSetStatus ?? (() => undefined)}
        />
        {props.linked ? (
          props.folderMissing ? (
            <>
              <button
                type="button"
                className="sp-btn ghost sm"
                disabled
                title="Off until you relink the folder: there is nothing to commit in"
                data-does="Off until you relink the folder: there is nothing to commit in"
                data-feature="F647"
              >
                Commit…
              </button>
              <button
                type="button"
                className="sp-btn ink sm"
                disabled
                title="Off until you relink the folder: there is nothing to push from"
                data-does="Off until you relink the folder: there is nothing to push from"
                data-feature="F647"
              >
                Push…
              </button>
            </>
          ) : (
            <>
              <Btn
                label="Commit…"
                sm
                does="Commits the folder’s changes with your message; Spekin may also commit for a task you gave it. Nothing leaves this computer"
                feature="F646"
                onClick={props.onCommit ?? (() => undefined)}
              />
              <Btn
                label="Push…"
                sm
                cls="ink"
                does="Opens the push confirm: nothing is pushed until you press Push in it; never forced"
                feature="F646"
                onClick={props.onPush ?? (() => undefined)}
              />
            </>
          )
        ) : props.onLinkFolder ? (
          <Btn
            label="Link its folder"
            sm
            cls="ink"
            icon="link"
            does="Opens Link a folder for this project; nothing is copied"
            feature="F645"
            onClick={props.onLinkFolder}
          />
        ) : null}
      </div>
    </div>
  );
}

export function ReleaseTimelineCard({
  releases,
  mergesRow,
  emptyMergesCount = 0,
  autoMoveNote,
}: {
  releases: ReleaseRow[];
  mergesRow?: { summary: string; newest: string } | null;
  emptyMergesCount?: number;
  autoMoveNote?: string;
}) {
  return (
    <div className="rea-tlc" data-feature="F645">
      <div className="rea-sumh">
        <b>Releases</b>
        <span>newest first · a version tag is the only “deployed” signal</span>
      </div>
      {releases.length === 0 ? (
        <div className="rea-tlempty">
          <b>No releases yet.</b> A version tag such as <code>v1.0</code> marks a release. Merges to main do not count.{' '}
          {emptyMergesCount > 0 ? `${emptyMergesCount} merges on main so far.` : ''}
        </div>
      ) : (
        <>
          <ol className="rea-tl">
            {mergesRow ? (
              <li className="merge">
                <i />
                <b>main</b>
                <span>{mergesRow.summary}</span>
                <em>{mergesRow.newest}</em>
              </li>
            ) : null}
            {releases.map((r, i) => (
              <li key={r.version} className={i === 0 ? 'latest' : ''}>
                <i />
                <b>{r.version}</b>
                <span>{r.notes}</span>
                <em>{r.dateCommit}</em>
                {i === 0 ? <Pill tone="ok" label="live" /> : null}
              </li>
            ))}
          </ol>
          {autoMoveNote ? (
            <p className="rea-fine">
              <Icon name="flag" size={12} /> {autoMoveNote}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function PushConfirmDialog({
  branch = 'origin/main',
  commits,
  uncommittedNote,
  error,
  busy,
  onCancel,
  onConfirm,
}: {
  branch?: string;
  commits: { sha: string; subject: string }[];
  uncommittedNote: string;
  error?: string | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const n = commits.length;
  return (
    <>
      <div className="rea-scrim" onClick={onCancel} />
      <div className="rea-dlg" role="dialog" aria-modal="true" aria-label="Push confirm" data-feature="F646">
        <h3>
          Push {n} {n === 1 ? 'commit' : 'commits'} to {branch}?
        </h3>
        <p>From the linked folder. Nothing leaves this computer until you press Push. Never forced.</p>
        <ul className="rea-commits">
          {commits.map((c) => (
            <li key={c.sha}>
              <code>{c.sha}</code>
              {c.subject}
            </li>
          ))}
        </ul>
        <p className="rea-fine">{uncommittedNote}</p>
        {error ? (
          <p className="rea-fine" role="alert">
            {error}
          </p>
        ) : null}
        <div className="rea-acts">
          <Btn label="Cancel" cls="plain" does="Closes the dialog; nothing is pushed" feature="F646" onClick={onCancel} />
          <span className="sp-fill" />
          {busy ? (
            <button type="button" className="sp-btn ink" disabled data-does="Pushing commits to the remote branch" data-feature="F646">
              Pushing…
            </button>
          ) : (
            <Btn
              label={`Push ${n} ${n === 1 ? 'commit' : 'commits'}`}
              cls="ink"
              does={`Pushes exactly the ${n} commits shown to ${branch} (POST git/push with the count); refuses if the count changed`}
              feature="F646"
              onClick={onConfirm}
            />
          )}
        </div>
      </div>
    </>
  );
}

export function FolderNotFoundBanner({
  path,
  onRelink,
  onUnlink,
}: {
  path: string;
  onRelink?: () => void;
  onUnlink?: () => void;
}) {
  return (
    <div className="rea-banner" role="alert" data-feature="F647">
      <Icon name="alert" size={16} />
      <div>
        <b>Folder not found.</b> The linked folder is no longer at <code>{path}</code>. Spekin does not search for it. Relink it to the same
        repository, or unlink it.
      </div>
      <Btn
        label="Relink…"
        sm
        cls="ink"
        does="Opens Choose in Finder; only a folder with the same repository is accepted"
        feature="F647"
        onClick={onRelink ?? (() => undefined)}
      />
      <Btn
        label="Unlink"
        sm
        cls="plain"
        does="Removes the link record; the folder itself is never touched"
        feature="F647"
        onClick={onUnlink ?? (() => undefined)}
      />
    </div>
  );
}

export function SiteStatesShowcase({
  mode,
  until,
  note,
  onMode,
  onUntil,
  onNote,
  onSave,
  onCancel,
  onLinkFolder,
}: {
  mode: 'check' | 'maint';
  until: string;
  note: string;
  onMode?: (m: 'check' | 'maint') => void;
  onUntil?: (v: string) => void;
  onNote?: (v: string) => void;
  onSave?: () => void;
  onCancel?: () => void;
  onLinkFolder?: () => void;
}) {
  const mini = (state: SiteCheckState) => (
    <div className="rea-mini" key={state}>
      <div className="rea-kv">
        <span>Live site</span>
        <SiteStatusValue state={state} />
      </div>
    </div>
  );
  return (
    <div className="rea-states">
      <div className="rea-scard" data-feature="F643">
        <span className="rea-sk">Live check</span>
        {(['checking', 'up', 'slow', 'down', 'maint'] as const).map(mini)}
      </div>
      <div className="rea-pop" role="dialog" aria-label="Set status by hand" data-feature="F644">
        <div className="rea-sumh">
          <b>Set status by hand</b>
          <span>for planned work; the check keeps running underneath</span>
        </div>
        <div className="rea-seg" role="radiogroup" aria-label="Status">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'check'}
            data-does="Clears the override; the status comes from the live check again"
            data-feature="F644"
            onClick={() => onMode?.('check')}
          >
            From the check
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'maint'}
            data-does="Shows Planned maintenance instead of Down until the end time"
            data-feature="F644"
            onClick={() => onMode?.('maint')}
          >
            Planned maintenance
          </button>
        </div>
        <label className="rea-fl">
          <span>Until</span>
          {onUntil ? (
            <input className="rea-in" value={until} onChange={(e) => onUntil(e.target.value)} />
          ) : (
            <span className="rea-in">{until}</span>
          )}
        </label>
        <label className="rea-fl">
          <span>Note</span>
          {onNote ? (
            <input className="rea-in" value={note} onChange={(e) => onNote(e.target.value)} />
          ) : (
            <span className="rea-in">{note}</span>
          )}
        </label>
        <div className="rea-acts">
          <Btn
            label="Save"
            sm
            cls="ink"
            does="Saves the override; it ends by itself at the end time"
            feature="F644"
            onClick={onSave ?? (() => undefined)}
          />
          <Btn label="Cancel" sm cls="plain" does="Closes without a change" feature="F644" onClick={onCancel ?? (() => undefined)} />
        </div>
      </div>
      <div className="rea-scard" data-feature="F645">
        <span className="rea-sk">No release yet</span>
        <p>
          <b>No releases yet.</b> A version tag such as <code>v1.0</code> marks a release. Merges to main do not count.
        </p>
        <span className="rea-sk">No folder linked</span>
        <p>
          Your own project has no folder, so Spekin cannot read tags or push.{' '}
          <button
            type="button"
            className="rea-link"
            data-does="Opens Link a folder for this project; nothing is copied"
            data-feature="F645"
            onClick={onLinkFolder}
          >
            Link its folder
          </button>
        </p>
      </div>
    </div>
  );
}
