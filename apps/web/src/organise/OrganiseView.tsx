import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrganiseDiff, OrganiseJob, OrganiseScan } from '@spekin/contracts';
import { Icon, type IconName } from '../ui/Icon';
import type { OrganiseSource } from './organise-source';
import {
  applyBlocker,
  blockedTitle,
  failSummary,
  gateResult,
  isBuild,
  moveToExclude,
  plural,
  riskPill,
  rollbackLine,
  runnerName,
  scoreTone,
  selectionLine,
  spans,
  STEP_ICON,
  STEP_ING,
  STEP_SHORT,
  testCounts,
  type Tone,
} from './organise-text';

// S64 Codebase organiser (Item 75, approved 13 Dec 2026; board
// docs/design/spekin-canvas/project/S64-codebase-organiser.dc.html, five states: plan, applying, done,
// blocked, clean). A self-contained module: it draws its own work area (.org-work) and its own
// inspector (.sp-insp) and talks to the shell only through props, so the shared stage layout
// (item 91) can host it as it is. Read-only until Approve; push stays with the S59 push confirm.

export type OrganiseState = 'loading' | 'plan' | 'applying' | 'done' | 'blocked' | 'clean';

export interface OrganiseStatus {
  state: OrganiseState;
  pill: [Tone, string];
  git: string;
}

export interface OrganiseViewProps {
  linkId: string;
  name: string;
  path: string;
  source: OrganiseSource;
  /** Switch to the Files explorer tab. */
  onOpenFiles: () => void;
  /** Open the S59 push confirm (never pushes by itself). */
  onPush: () => void;
  /** Draw the inspector beside the work area (the StageBar Readiness toggle). */
  inspector?: boolean;
  /** Show the stage readiness inspector (the Overview tab). */
  onReadiness: () => void;
  /** The tab pill and git chip text for the shell. */
  onStatus?: (s: OrganiseStatus) => void;
  /** The folder's git changed (commit, rollback, revert): the shell reads it again. */
  onChanged?: () => void;
}

const POLL_MS = 700;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The board pill, including the `inf` tone the shared Pill type does not carry. */
export function OPill({ tone, label }: { tone: Tone; label: string }) {
  return <span className={'pill ' + tone}>{label}</span>;
}

function Code({ text }: { text: string }) {
  return <>{spans(text).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>;
}

function Btn(props: { label: string; icon?: IconName; cls?: 'ink' | 'ghost' | 'plain'; does: string; f: string; disabled?: boolean; title?: string; onClick: () => void }) {
  const { label, icon, cls = 'ghost', does, f, disabled, title, onClick } = props;
  return (
    <button type="button" className={'sp-btn ' + cls + ' sm'} data-does={does} data-feature={f} disabled={disabled} title={title} onClick={onClick}>
      {icon ? <Icon name={icon} size={14} /> : null}
      {label}
    </button>
  );
}

function Inspector(props: { badge: [Tone, string]; sub: string; stats: [string, string][]; onReadiness: () => void }) {
  return (
    <aside className="sp-insp" aria-label="Inspector" data-feature="F108">
      <div className="sp-ih">
        <div className="a">
          <b>Organiser audit</b>
          <OPill tone={props.badge[0]} label={props.badge[1]} />
          <span className="sp-fill" />
        </div>
        <div className="s">{props.sub}</div>
      </div>
      <div className="sp-itabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" data-does="Shows codebase structure audit metrics" data-feature="F671" onClick={() => undefined}>
          Audit
        </button>
        <button type="button" role="tab" aria-selected="false" data-does="Shows stage readiness overview" data-feature="F108" onClick={props.onReadiness}>
          Readiness
        </button>
      </div>
      <div className="sp-ib">
        <div className="lp-insp-list">
          {props.stats.map(([k, v]) => (
            <div key={k} className="lp-insp-stat">
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}

function stepClass(state: string) {
  return 'org-step' + (state === 'done' ? ' done' : state === 'run' ? ' run' : state === 'fail' ? ' fail' : '');
}

function stepIcon(state: string, i: number): IconName {
  if (state === 'done') return 'check';
  if (state === 'run') return 'spark';
  if (state === 'fail') return 'alert';
  return STEP_ICON[i] as IconName;
}

export function OrganiseView({ linkId, name, path, source, inspector = true, onOpenFiles, onPush, onReadiness, onStatus, onChanged }: OrganiseViewProps) {
  const [scan, setScan] = useState<OrganiseScan | null>(null);
  const [scanning, setScanning] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [job, setJob] = useState<OrganiseJob | null>(null);
  const [showJob, setShowJob] = useState(false);
  const [diff, setDiff] = useState<OrganiseDiff | null>(null);
  const [busy, setBusy] = useState(false);
  const keep = useRef<Set<string> | null>(null);

  const rescan = useCallback(async () => {
    setScanning(true);
    try {
      const s = await source.scan(linkId);
      setScan(s);
      const prior = keep.current;
      keep.current = null;
      setSelected(new Set(s.moves.map((m) => m.from).filter((f) => !prior || prior.has(f))));
      setError(null);
    } catch (e) {
      setError(said(e));
    } finally {
      setScanning(false);
    }
  }, [source, linkId]);

  useEffect(() => {
    setJob(null);
    setShowJob(false);
    void rescan();
    // A run still going (a reload mid-apply) is shown again.
    void source.status(linkId).then(
      (j) => {
        if (j && j.state === 'running') {
          setJob(j);
          setShowJob(true);
        }
      },
      () => undefined,
    );
  }, [source, linkId, rescan]);

  // Poll the running apply.
  useEffect(() => {
    if (!job || job.state !== 'running') return;
    let live = true;
    const t = window.setTimeout(() => {
      void source.status(linkId).then(
        (j) => {
          if (!live || !j) return;
          setJob(j);
          if (j.state !== 'running') onChanged?.();
        },
        (e) => live && setError(said(e)),
      );
    }, POLL_MS);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [job, source, linkId, onChanged]);

  useEffect(() => {
    if (!diff) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setDiff(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [diff]);

  const state: OrganiseState = useMemo(() => {
    if (job && showJob) {
      if (job.state === 'running') return 'applying';
      if (job.state === 'done') return 'done';
      return 'blocked';
    }
    if (!scan) return 'loading';
    return scan.moves.length ? 'plan' : 'clean';
  }, [job, showJob, scan]);

  const selCount = scan ? scan.moves.filter((m) => selected.has(m.from)).length : 0;
  const blocker = scan ? applyBlocker(scan, selCount) : 'Scanning…';
  const branch = job?.branch || scan?.git.branch || 'main';

  const status: OrganiseStatus = useMemo(() => {
    const g = scan?.git;
    const chip = g ? (g.repo ? g.branch + ' · ' + (g.clean ? 'clean' : plural(g.dirty, 'change') + ' uncommitted') + ' · ' + g.ahead + ' ahead' : 'No git') : 'Scanning…';
    switch (state) {
      case 'applying':
        return {
          state,
          pill: ['inf', 'Applying · ' + (job?.step ?? 1) + ' / 4'],
          git: branch + ' · applying · ' + (job?.base ?? ''),
        };
      case 'done':
        return {
          state,
          pill: ['ok', 'Applied · ' + (job?.commit ?? '')],
          git: branch + ' · clean · ' + (job?.ahead ?? 0) + ' ahead',
        };
      case 'blocked':
        return { state, pill: ['bad', 'Rolled back'], git: chip };
      case 'clean':
        return {
          state,
          pill: ['ok', 'Clean · ' + (scan?.score ?? 0) + ' / 100'],
          git: chip,
        };
      case 'plan':
        return { state, pill: ['warn', 'Plan ready · read-only'], git: chip };
      default:
        return { state, pill: ['mute', 'Scanning…'], git: chip };
    }
  }, [state, scan, job, branch]);

  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  const approve = async () => {
    if (!scan || blocker) return;
    setBusy(true);
    try {
      const moves = scan.moves.filter((m) => selected.has(m.from)).map((m) => ({ from: m.from, to: m.to }));
      const j = await source.apply(linkId, { base: scan.git.base, moves });
      setJob(j);
      setShowJob(true);
      setError(null);
    } catch (e) {
      setError(said(e));
      void rescan();
    } finally {
      setBusy(false);
    }
  };

  const backToPlan = (exclude?: string | null) => {
    keep.current = new Set(selected);
    if (exclude) keep.current.delete(exclude);
    setShowJob(false);
    void rescan();
  };

  const toggle = (from: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(from)) n.delete(from);
      else n.add(from);
      return n;
    });

  const errorBanner = error ? (
    <div className="sp-banner bad" role="alert">
      <span className="ib">
        <Icon name="alert" size={16} />
      </span>
      <p>
        <b>The organiser could not finish that.</b> {error}
      </p>
    </div>
  ) : null;

  let work: React.ReactNode;
  let insp: React.ReactNode;

  if (state === 'loading' || !scan) {
    work = (
      <>
        {errorBanner}
        <div className="org-guard" role="status">
          <Icon name="lock" size={15} />
          <span>
            <b>{scanning ? 'Scanning the folder, read-only…' : 'No scan yet.'}</b> Reading <code>{path}</code> against the <code>/mattpo-mode</code> structure standard. Nothing on
            disk changes.
          </span>
        </div>
        {!scanning ? <Btn label="Re-scan" icon="history" does="Re-runs the read-only structure audit against the linked folder" f="F671" onClick={() => void rescan()} /> : null}
      </>
    );
    insp = (
      <Inspector
        badge={['mute', 'Scanning']}
        sub="Read-only audit"
        stats={[
          ['Working tree', '–'],
          ['Git policy', 'Local commit only'],
        ]}
        onReadiness={onReadiness}
      />
    );
  } else if (state === 'plan') {
    const gateLine = scan.gate.commands.length ? scan.gate.commands.join(' && ') : '';
    work = (
      <>
        {errorBanner}
        <div className="org-guard" role="status">
          <Icon name="lock" size={15} />
          <span>
            <b>Read-only until you approve.</b> Inspect the before/after tree and move plan below. Nothing changes on disk until you press Approve &amp; apply plan; push always
            asks separately.
          </span>
        </div>
        {blocker && selCount ? (
          <div className="sp-banner warn" role="status">
            <span className="ib">
              <Icon name="alert" size={16} />
            </span>
            <p>
              <b>Apply is off.</b> {blocker}
            </p>
          </div>
        ) : null}
        <div className="org-audit" data-feature="F671">
          <div className="org-score-col">
            <div className={'org-score' + (scan.score >= 90 ? ' ok' : '')}>
              <b>{scan.score}</b>
              <span>/ 100</span>
            </div>
            <div className="org-audit-info">
              <div className="org-audit-row">
                <h1>Enterprise structure audit</h1>
                <OPill tone={scoreTone(scan.score) === 'inf' ? 'inf' : scoreTone(scan.score)} label={scan.verdict} />
                <OPill tone="mute" label="/mattpo-mode" />
              </div>
              <ul className="org-issues">
                {scan.findings.map((f) => (
                  <li key={f.kind}>
                    <i />
                    <Code text={f.text} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="org-audit-acts">
            <Btn
              label="Re-scan"
              icon="history"
              does="Re-runs the read-only structure audit against the linked folder"
              f="F671"
              disabled={scanning || busy}
              onClick={() => void rescan()}
            />
            <Btn
              label="Approve & apply plan"
              cls="ink"
              icon="check"
              does={'Applies the ' + selCount + ' selected moves, updates ' + plural(scan.imports_total, 'import') + ', runs tests/build, and commits locally (never pushes)'}
              f="F674"
              disabled={!!blocker || busy || scanning}
              title={blocker ?? undefined}
              onClick={() => void approve()}
            />
          </div>
        </div>
        <div className="org-trees" data-feature="F672">
          <div className="org-tree-card">
            <div className="org-tree-hd">
              <b>Before (current folder)</b>
              <span>{scan.before_note}</span>
            </div>
            <ul className="org-tree-list">
              {scan.before.map((t) => (
                <li key={t.path} className={t.mark === 'move' ? 'mv' : undefined}>
                  <Icon name="doc" size={13} />
                  {t.path}
                  <em>{t.tag}</em>
                </li>
              ))}
            </ul>
          </div>
          <div className="org-tree-card">
            <div className="org-tree-hd">
              <b>After (proposed deep modules)</b>
              <span>{scan.after_note}</span>
            </div>
            <ul className="org-tree-list">
              {scan.after.map((t) => (
                <li key={t.path} className={t.mark === 'new' ? 'nw' : undefined}>
                  <Icon name="doc" size={13} />
                  {t.path}
                  <em>{t.tag}</em>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="org-plan" role="table" aria-label="Proposed move plan" data-feature="F673">
          <div className="org-plan-hd">
            <b>Proposed move plan</b>
            <span>{selectionLine(scan, selected)}</span>
          </div>
          <div className="org-tbl-hd" role="row">
            <span />
            <span>Source → Target</span>
            <span>Reason</span>
            <span>Imports</span>
            <span>Risk</span>
          </div>
          {scan.moves.map((m) => {
            const on = selected.has(m.from);
            const [tone, label] = riskPill(m.risk);
            return (
              <div key={m.from} className="org-tbl-row" role="row">
                <button
                  type="button"
                  className="org-chk"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={'Include move ' + m.from + ' to ' + m.to}
                  data-does={'Toggles whether ' + m.from + ' is included in the apply plan'}
                  data-feature="F673"
                  onClick={() => toggle(m.from)}
                >
                  {on ? <Icon name="check" size={11} stroke={2.5} /> : null}
                </button>
                <span className="org-path">
                  <span className="from">{m.from}</span>
                  <span className="arr">→</span>
                  <span className="to">{m.to}</span>
                </span>
                <span className="org-why">{m.reason}</span>
                <span className="org-imp">{plural(m.imports, 'import')}</span>
                <OPill tone={tone} label={label} />
              </div>
            );
          })}
          <div className="org-plan-ft">
            <span>
              Requires clean git tree ·{' '}
              {gateLine ? (
                <>
                  gate <code>{gateLine}</code> · then one local commit
                </>
              ) : (
                'no test or build gate found · apply stays off'
              )}
            </span>
            <Btn
              label={'Approve & apply plan (' + plural(selCount, 'move') + ')'}
              cls="ink"
              icon="check"
              does={'Confirms and starts the 4-step apply pipeline (move, update imports, test/build, local commit)'}
              f="F674"
              disabled={!!blocker || busy || scanning}
              title={blocker ?? undefined}
              onClick={() => void approve()}
            />
          </div>
        </div>
      </>
    );
    insp = (
      <Inspector
        badge={[scoreTone(scan.score), 'Score ' + scan.score + ' / 100']}
        sub={'Read-only proposal · ' + plural(scan.moves.length, 'move')}
        stats={[
          ['Moves selected', selCount + ' / ' + scan.moves.length],
          [
            'Imports affected',
            plural(
              scan.moves.filter((m) => selected.has(m.from)).reduce((a, m) => a + m.imports, 0),
              'path',
            ),
          ],
          ['Working tree', !scan.git.repo ? 'Not a git repo' : scan.git.clean ? 'Clean (' + scan.git.base + ')' : plural(scan.git.dirty, 'change') + ' uncommitted'],
          ['Git policy', 'Local commit only'],
        ]}
        onReadiness={onReadiness}
      />
    );
  } else if (state === 'applying' && job) {
    const queued = (i: number) =>
      i === 0
        ? 'Queued: `git mv` for ' + plural(job.moves, 'file')
        : i === 1
          ? 'Queued: rewrite ' + plural(job.imports, 'import specifier')
          : i === 2
            ? 'Queued: `' + job.gate.join(' && ') + '`'
            : 'Commits locally on `' + job.branch + '`; never pushes';
    work = (
      <>
        {errorBanner}
        <div className="org-steps" data-feature="F675">
          <div className="lp-shd">
            <div className="lp-shd-t">
              <div className="lp-shd-row">
                <h1>Applying approved move plan</h1>
                <OPill tone="inf" label={'Step ' + job.step + ' of 4 · ' + STEP_ING[job.step - 1]} />
              </div>
              <p>
                Running inside <code>{path}</code> on branch <code>{job.branch}</code> from base commit <code>{job.base}</code>.
              </p>
            </div>
          </div>
          <ol className="org-step-list">
            {job.steps.map((s, i) => (
              <li key={s.name} className={stepClass(s.state)}>
                <div className="org-step-top">
                  <Icon name={stepIcon(s.state, i)} size={14} />
                  {s.name}
                </div>
                <p>
                  <Code text={s.state === 'queued' ? queued(i) : s.detail} />
                </p>
              </li>
            ))}
          </ol>
        </div>
        <div className="org-log" data-feature="F675">
          <div className="org-plan-hd">
            <b>Live execution log</b>
            <span>
              step {job.step} of 4 · {(job.elapsed_ms / 1000).toFixed(1)} s elapsed
            </span>
          </div>
          <pre>{job.log.join('\n')}</pre>
        </div>
        <div className="org-safe">
          <p>
            <b>Safe cancel &amp; automatic rollback:</b> Cancelling now — or any failed test in step 3 — resets the folder cleanly back to <code>{job.base}</code> so nothing is
            left half-moved.
          </p>
          <Btn
            label="Cancel & rollback"
            cls="plain"
            icon="undo"
            does={'Stops execution and restores the linked folder cleanly to base commit ' + job.base}
            f="F675"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void source
                .cancel(linkId)
                .then(setJob, (e) => setError(said(e)))
                .finally(() => setBusy(false));
            }}
          />
        </div>
      </>
    );
    insp = (
      <Inspector
        badge={['inf', 'Running']}
        sub={'Step ' + job.step + ' of 4 · ' + STEP_SHORT[job.step - 1]}
        stats={[
          ['Base commit', job.base],
          ['Files moved', job.moved + ' / ' + job.moves],
          ['Imports updated', job.imports_done + ' / ' + job.imports],
          ['Push behaviour', 'Never automatic'],
        ]}
        onReadiness={onReadiness}
      />
    );
  } else if (state === 'done' && job) {
    const results = job.gate_results.map(gateResult);
    const testIdx = results.findIndex((r) => !isBuild(r.cmd));
    const test = testIdx >= 0 ? results[testIdx] : undefined;
    const testOut = testIdx >= 0 ? (job.gate_outputs[testIdx] ?? '') : '';
    const counts = testCounts(testOut);
    const build = results.find((r) => isBuild(r.cmd));
    const testLine = counts ? counts.passed + ' / ' + counts.total + ' pass' : test ? 'Passed' : 'No tests';
    const upstream = scan.git.upstream;
    const gain = job.score_after - job.score_before;
    work = (
      <>
        {errorBanner}
        <div className="sp-banner ok" role="status" data-feature="F676">
          <span className="ib">
            <Icon name="check" size={16} />
          </span>
          <p>
            <b>Organise complete and verified locally.</b> Local commit <code>{job.commit}</code> is ready on <code>{job.branch}</code>. Nothing has been pushed
            {upstream ? (
              <>
                {' '}
                to <code>{upstream}</code>
              </>
            ) : null}
            .
          </p>
        </div>
        <div className="org-metrics" data-feature="F676">
          <div className="org-metric">
            <span>Structure score</span>
            <b>
              {job.score_before} → {job.score_after}
            </b>
            <em>
              {(gain >= 0 ? '+' : '') + gain} · {job.score_after >= 90 ? 'enterprise-clean' : job.score_after >= 70 ? 'fair structure' : 'needs structure'}
            </em>
          </div>
          <div className="org-metric">
            <span>Files moved</span>
            <b>{plural(job.moves, 'move')}</b>
            <em>
              {job.imports} imports rewritten · {job.broken} broken
            </em>
          </div>
          <div className="org-metric">
            <span>Test &amp; build proof</span>
            <b>{testLine}</b>
            <em>
              {test ? runnerName(testOut, test.cmd) + ' ' + test.secs + ' s' : 'no test step'} · {build ? 'build clean' : 'no build step'}
            </em>
          </div>
          <div className="org-metric">
            <span>Local commit</span>
            <b>{job.commit}</b>
            <em>
              {job.branch} · {upstream ? job.ahead + ' ahead of ' + upstream : 'no upstream branch'}
            </em>
          </div>
        </div>
        <div className="org-proof" data-feature="F676">
          <div className="lp-sh">
            <b>Verification proof</b>
            <span>all checks passed before commit</span>
          </div>
          <ul className="org-proof-list">
            <li>
              <span className="dot ok" />
              Import graph resolved cleanly across {plural(job.files_touched, 'file')}
              <em>{job.broken} unresolved</em>
            </li>
            {results.map((r, i) => {
              const c = testCounts(job.gate_outputs[i] ?? '');
              return (
                <li key={r.cmd}>
                  <span className="dot ok" />
                  <code>{r.cmd}</code> — {isBuild(r.cmd) ? 'production bundle clean' : c ? c.passed + ' passed, ' + c.failed + ' failed' : 'passed (exit 0)'}
                  <em>{r.secs} s</em>
                </li>
              );
            })}
            <li>
              <span className="dot ok" />
              Local commit <code>{job.commit}</code> — refactor: organise modules per mattpo-mode
              <em>not pushed</em>
            </li>
          </ul>
        </div>
        <div className="org-pushbar" data-feature="F677">
          <p>
            <b>Push stays gated:</b> review the diff locally, or open the S59 Push confirm dialog when you are ready to send <code>{job.commit}</code> to{' '}
            <code>{upstream || 'its remote'}</code>.
          </p>
          <div className="org-pushbar-acts">
            <Btn
              label="View commit diff"
              icon="diff"
              does={'Opens the read-only git diff for local commit ' + job.commit}
              f="F676"
              onClick={() => void source.diff(linkId, job.commit).then(setDiff, (e) => setError(said(e)))}
            />
            <Btn
              label="Revert commit"
              cls="plain"
              icon="undo"
              does={'Reverts local commit ' + job.commit + ' cleanly on ' + job.branch}
              f="F676"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void source
                  .revert(linkId, job.commit)
                  .then(
                    (r) => {
                      if (!r.ok) return setError(r.output || 'git revert failed');
                      onChanged?.();
                      backToPlan();
                    },
                    (e) => setError(said(e)),
                  )
                  .finally(() => setBusy(false));
              }}
            />
            <Btn
              label="Push to origin (confirm)…"
              cls="ink"
              icon="share"
              does="Opens the S59 push confirm dialog; nothing leaves this computer until you press Push there"
              f="F677"
              onClick={onPush}
            />
          </div>
        </div>
      </>
    );
    insp = (
      <Inspector
        badge={[scoreTone(job.score_after), 'Score ' + job.score_after + ' / 100']}
        sub={'Verified locally · ' + job.ahead + ' ahead'}
        stats={[
          ['Local commit', job.commit],
          ['Tests', testLine],
          ['Build', build ? 'Clean' : 'No build step'],
          ['Remote origin', 'Not pushed'],
        ]}
        onReadiness={onReadiness}
      />
    );
  } else if (state === 'blocked' && job) {
    const failIdx = job.steps.findIndex((s) => s.state === 'fail');
    const shown = job.steps.slice(0, failIdx >= 0 ? failIdx + 1 : job.step);
    const done = (i: number) =>
      i === 0 ? plural(job.moved, 'file') + ' moved' : i === 1 ? job.imports + ' static imports updated' : i === 2 ? job.gate.join(' && ') + ' passed' : 'Committed';
    const failedCmd = job.failed.split(' · ')[0] ?? job.failed;
    const counts = testCounts(job.output);
    const exclude = scan ? moveToExclude(job, scan, selected) : null;
    work = (
      <>
        {errorBanner}
        <div className="sp-banner bad" role="alert" data-feature="F678">
          <span className="ib">
            <Icon name="alert" size={16} />
          </span>
          <p>
            <b>{blockedTitle(job)}</b> Your linked folder is back at clean commit <code>{job.base}</code>; no commit was created and nothing was left broken.
          </p>
        </div>
        <div className="org-steps">
          <ol className="org-step-list">
            {shown.map((s, i) => (
              <li key={s.name} className={stepClass(s.state === 'fail' ? 'fail' : 'done')}>
                <div className="org-step-top">
                  <Icon name={s.state === 'fail' ? 'alert' : 'check'} size={14} />
                  {s.name}
                </div>
                <p>{s.state === 'fail' ? failSummary(job) : done(i)}</p>
              </li>
            ))}
            <li className="org-step done">
              <div className="org-step-top">
                <Icon name="undo" size={14} />
                Rollback complete
              </div>
              <p>
                Clean tree restored at <code>{job.base}</code>
              </p>
            </li>
          </ol>
        </div>
        <div className="org-log" data-feature="F678">
          <div className="org-plan-hd">
            <b>Failing check output</b>
            <span>
              {job.failed} · rolled back in {(job.rollback_ms / 1000).toFixed(1)} s
            </span>
          </div>
          <pre className="fail">{[job.output, rollbackLine(job)].filter(Boolean).join('\n')}</pre>
        </div>
        <div className="org-safe">
          <p>
            <b>Why it stopped:</b> <Code text={job.hint} />
          </p>
          <div className="org-pushbar-acts">
            <Btn label="Back to move plan" cls="plain" does="Returns to the editable move plan with all selections preserved" f="F678" onClick={() => backToPlan()} />
            <Btn
              label="Exclude failing move & re-plan"
              cls="ink"
              icon="spark"
              does={'Unchecks ' + (exclude ?? 'the failing move') + ' and returns to the move plan for approval'}
              f="F678"
              disabled={!exclude}
              onClick={() => backToPlan(exclude)}
            />
          </div>
        </div>
      </>
    );
    insp = (
      <Inspector
        badge={['bad', 'Rolled back']}
        sub={(job.state === 'cancelled' ? 'Cancelled' : 'Step ' + job.step + ' failed') + ' · tree clean'}
        stats={[
          ['Restored commit', job.base],
          ['Working tree', 'Clean'],
          ['Failed check', job.state === 'cancelled' ? 'Cancelled' : counts && counts.failed ? failedCmd + ' (' + counts.failed + ' fail)' : failedCmd],
          ['Local commit', 'None created'],
        ]}
        onReadiness={onReadiness}
      />
    );
  } else {
    const t = scan.tiles;
    const clean = scan.score >= 90;
    work = (
      <>
        {errorBanner}
        <div className="org-clean" data-feature="F679">
          <div className="org-clean-hd">
            <div className={'org-score' + (clean ? ' ok' : '')}>
              <b>{scan.score}</b>
              <span>/ 100</span>
            </div>
            <div>
              <div className="org-audit-row">
                <h1>{clean ? 'Codebase structure is enterprise-clean' : 'No safe moves to propose'}</h1>
                <OPill tone="ok" label="No moves needed" />
                <OPill tone="mute" label="/mattpo-mode" />
              </div>
              <p>
                {clean
                  ? name + ' already follows deep-module boundaries, co-located tests, and clean feature directories. No file moves or import rewrites are recommended.'
                  : name +
                    ' has findings the organiser cannot fix by moving files (' +
                    scan.findings.map((f) => f.kind.replace('_', ' ')).join(', ') +
                    '). No file moves or import rewrites are recommended.'}
              </p>
            </div>
          </div>
          <div className="org-clean-grid">
            <div className="org-clean-tile">
              <span>Module depth</span>
              <b>{t.shallow_wrappers ? 'Some wrappers' : 'Deep modules'}</b>
              <em>{t.shallow_wrappers} shallow pass-through wrappers</em>
            </div>
            <div className="org-clean-tile">
              <span>Boundaries</span>
              <b>{t.cycle_leaks ? 'Import cycles' : 'Clean imports'}</b>
              <em>{t.cycle_leaks} cross-feature cycle leaks</em>
            </div>
            <div className="org-clean-tile">
              <span>Verification</span>
              <b>Co-located tests</b>
              <em>{t.colocated_pct}% of feature modules covered</em>
            </div>
          </div>
          <div className="org-pushbar-acts">
            <Btn
              label="Re-check structure"
              cls="ink"
              icon="history"
              does="Re-runs the read-only /mattpo-mode structure audit on the linked folder"
              f="F679"
              disabled={scanning}
              onClick={() => void rescan()}
            />
            <Btn label="Open Files explorer" icon="layers" does="Switches to the S59 Clausarium-style subfolder Explorer tab" f="F628" onClick={onOpenFiles} />
          </div>
        </div>
      </>
    );
    insp = (
      <Inspector
        badge={[scoreTone(scan.score), 'Score ' + scan.score + ' / 100']}
        sub={'Checked just now · ' + plural(scan.findings.length, 'issue')}
        stats={[
          ['Proposed moves', '0'],
          ['Shallow wrappers', String(t.shallow_wrappers)],
          ['Working tree', !scan.git.repo ? 'Not a git repo' : scan.git.clean ? 'Clean' : plural(scan.git.dirty, 'change') + ' uncommitted'],
          ['Last audit', 'Just now'],
        ]}
        onReadiness={onReadiness}
      />
    );
  }

  return (
    <>
      <div className="org-work" data-organise-state={state}>
        {work}
      </div>
      {inspector ? insp : null}
      {diff ? (
        <>
          <div className="int-scrim" onClick={() => setDiff(null)} />
          <div className="int-mod lp-push org-diff" role="dialog" aria-label="Commit diff">
            <div className="int-mh">
              <b>Commit {diff.commit}</b>
              <span className="sp-fill" />
              <button type="button" className="sp-ibtn sm" aria-label="Close" data-does="Closes the diff" data-feature="F676" onClick={() => setDiff(null)}>
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className="int-mb">
              <div className="org-log">
                <pre>{diff.text + (diff.truncated ? '\n… (cut at 200 KB)' : '')}</pre>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
