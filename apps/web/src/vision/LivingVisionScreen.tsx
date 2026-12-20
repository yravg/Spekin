// Cross-Session Living Vision & Multi-Agent Artifact Sync (S90-S93, F822-F841).
// Implements all 4 approved screens from docs/design/living-vision-sync/:
//   - S90: Living Vision Hub (F822-F827)
//   - S91: Session Connectors & Historical Backfill (F828-F832)
//   - S92: Live Canvas, Worktree F-ID Collision Guard & MCP Hooks (F833-F837)
//   - S93: Mobile 390px Triage, 1024px Rail, Session Search & RLVR Gate (F838-F841)
//
// Propose-only T1 -> T2 law: AI/sessions propose deltas; accepted state only changes on
// explicit Accept (with 1-step Undo) or non-mutating Fork as What-If.

import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { VisionSyncState } from '@spekin/contracts';
import {
  acceptVisionProposal,
  fetchVisionSync,
  forkVisionProposal,
  resolveVisionContradiction,
  scanVisionSessions,
  undoVisionProposal,
} from '../data/api';
import { dataMode, SAMPLE_PROJECT_ID } from '../data/source';
import { Pill } from '../ui/Pill';
import { openPalette } from '../workspace/Palette';
import { ScreenChip } from '../workspace/ScreenChip';
import { computeVisionCertainty, sampleVisionSyncState } from './vision-data';
import './vision.css';

export type VisionTab = 'hub' | 'sessions' | 'canvas' | 'mobile';

const TAB_SCREEN: Record<VisionTab, string> = {
  hub: 'S90',
  sessions: 'S91',
  canvas: 'S92',
  mobile: 'S93',
};

function parseTab(raw: string | null): VisionTab {
  if (raw === 'sessions' || raw === 'canvas' || raw === 'mobile') return raw;
  return 'hub';
}

export function LivingVisionScreen({
  initialState,
  liveMode,
}: {
  initialState?: VisionSyncState;
  liveMode?: boolean;
} = {}) {
  const { project: projectParam = SAMPLE_PROJECT_ID } = useParams();
  const [search, setSearch] = useSearchParams();
  const tab = parseTab(search.get('tab'));
  const screenId = TAB_SCREEN[tab];
  const isLive = liveMode ?? (dataMode() === 'api' && projectParam !== SAMPLE_PROJECT_ID);

  const [state, setState] = useState<VisionSyncState>(
    () => initialState ?? sampleVisionSyncState(projectParam, projectParam === SAMPLE_PROJECT_ID ? 'Meranti Yard' : projectParam),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('SES-04');
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(false);
  const [sessionFilter, setSessionFilter] = useState<string>('');

  useEffect(() => {
    if (!isLive || initialState) return;
    let active = true;
    fetchVisionSync(projectParam)
      .then((loaded) => {
        if (active) {
          setState(loaded);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isLive, initialState, projectParam]);

  const setTab = (next: VisionTab) => {
    const params = new URLSearchParams(search);
    if (next === 'hub') params.delete('tab');
    else params.set('tab', next);
    setSearch(params, { replace: true });
  };

  const applyLocalAccept = (vdpId: string) => {
    setState((prev) => {
      const target = prev.proposals.find((p) => p.id === vdpId);
      if (!target || target.status === 'accepted_t2') return prev;
      const wasPending = target.status === 'pending_t1';
      const nextInputs = { ...prev.certainty_inputs };
      if (wasPending) nextInputs.pending_proposals = Math.max(0, nextInputs.pending_proposals - 1);
      let nextGoal = prev.vision_goal;
      if (target.target_kind === 'vision_goal') {
        nextGoal = target.after_line.replace(/^[+\s]+/, '');
        nextInputs.confirmed_decisions = Math.min(nextInputs.total_decisions, nextInputs.confirmed_decisions + 1);
      } else if (target.target_kind === 'decision') {
        nextInputs.confirmed_decisions = Math.min(nextInputs.total_decisions, nextInputs.confirmed_decisions + 1);
      } else if (target.target_kind === 'requirement') {
        nextInputs.grounded_requirements = Math.min(nextInputs.total_requirements, nextInputs.grounded_requirements + 1);
      } else if (target.target_kind === 'canvas_board') {
        nextInputs.synced_boards = Math.min(nextInputs.total_boards, nextInputs.synced_boards + 1);
      }
      const nextCertainty = computeVisionCertainty(nextInputs);
      return {
        ...prev,
        vision_goal: nextGoal,
        certainty_inputs: nextInputs,
        certainty: nextCertainty,
        proposals: prev.proposals.map((p) =>
          p.id === vdpId ? { ...p, status: 'accepted_t2', previous_goal: prev.vision_goal } : p,
        ),
        timeline: [
          ...prev.timeline,
          {
            rev: 'T2 · ' + vdpId,
            certainty_pct: nextCertainty.total,
            pillars: `Dec ${nextCertainty.decision_pts} · Req ${nextCertainty.requirement_pts} · UI ${nextCertainty.canvas_pts} · Hyg ${nextCertainty.hygiene_pts}`,
            source: target.source,
            delta: `Accepted ${vdpId} (${target.target_id})`,
          },
        ],
      };
    });
  };

  const applyLocalFork = (vdpId: string) => {
    setState((prev) => ({
      ...prev,
      proposals: prev.proposals.map((p) =>
        p.id === vdpId && p.status !== 'accepted_t2' ? { ...p, status: 'forked_what_if' } : p,
      ),
    }));
  };

  const applyLocalUndo = (vdpId: string) => {
    setState((prev) => {
      const target = prev.proposals.find((p) => p.id === vdpId);
      if (!target || target.status === 'pending_t1') return prev;
      const nextInputs = { ...prev.certainty_inputs };
      let nextGoal = prev.vision_goal;
      if (target.status === 'accepted_t2') {
        if (target.previous_goal) nextGoal = target.previous_goal;
        nextInputs.pending_proposals += 1;
        if (target.target_kind === 'vision_goal' || target.target_kind === 'decision') {
          nextInputs.confirmed_decisions = Math.max(0, nextInputs.confirmed_decisions - 1);
        } else if (target.target_kind === 'requirement') {
          nextInputs.grounded_requirements = Math.max(0, nextInputs.grounded_requirements - 1);
        } else if (target.target_kind === 'canvas_board') {
          nextInputs.synced_boards = Math.max(0, nextInputs.synced_boards - 1);
        }
      }
      return {
        ...prev,
        vision_goal: nextGoal,
        certainty_inputs: nextInputs,
        certainty: computeVisionCertainty(nextInputs),
        proposals: prev.proposals.map((p) =>
          p.id === vdpId ? { ...p, status: 'pending_t1', previous_goal: null } : p,
        ),
      };
    });
  };

  const applyLocalResolve = (cnfId: string, choice: string) => {
    setState((prev) => {
      const target = prev.contradictions.find((c) => c.id === cnfId);
      if (!target || target.resolved) return prev;
      const nextInputs = {
        ...prev.certainty_inputs,
        open_contradictions: Math.max(0, prev.certainty_inputs.open_contradictions - 1),
      };
      const nextCertainty = computeVisionCertainty(nextInputs);
      return {
        ...prev,
        certainty_inputs: nextInputs,
        certainty: nextCertainty,
        contradictions: prev.contradictions.map((c) =>
          c.id === cnfId ? { ...c, resolved: true, resolution: choice } : c,
        ),
        timeline: [
          ...prev.timeline,
          {
            rev: 'Resolved · ' + cnfId,
            certainty_pct: nextCertainty.total,
            pillars: `Dec ${nextCertainty.decision_pts} · Req ${nextCertainty.requirement_pts} · UI ${nextCertainty.canvas_pts} · Hyg ${nextCertainty.hygiene_pts}`,
            source: 'Contradiction resolver (' + choice + ')',
            delta: `Resolved ${cnfId} (+5 hygiene pts)`,
          },
        ],
      };
    });
  };

  const handleAccept = async (vdpId: string) => {
    if (!isLive) {
      applyLocalAccept(vdpId);
      return;
    }
    setBusy(vdpId);
    setError(null);
    try {
      setState(await acceptVisionProposal(projectParam, vdpId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleFork = async (vdpId: string) => {
    if (!isLive) {
      applyLocalFork(vdpId);
      return;
    }
    setBusy(vdpId);
    setError(null);
    try {
      setState(await forkVisionProposal(projectParam, vdpId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleUndo = async (vdpId: string) => {
    if (!isLive) {
      applyLocalUndo(vdpId);
      return;
    }
    setBusy(vdpId);
    setError(null);
    try {
      setState(await undoVisionProposal(projectParam, vdpId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleResolve = async (cnfId: string, choice: 'keep_accepted' | 'adopt_new' | 'fork_what_if') => {
    if (!isLive) {
      applyLocalResolve(cnfId, choice);
      return;
    }
    setBusy(cnfId);
    setError(null);
    try {
      setState(await resolveVisionContradiction(projectParam, cnfId, { choice }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleBackfillScan = async () => {
    if (!isLive) {
      setScanSummary('Idempotent scan complete: 0 new duplicates · all 6 connectors at cursor · 0 secrets leaked.');
      return;
    }
    setBusy('scan');
    setError(null);
    try {
      const res = await scanVisionSessions(projectParam, { spans: [] });
      setState(res.state);
      setScanSummary(
        `Idempotent scan complete: ${res.ingested} ingested · ${res.skipped_duplicates} duplicates skipped · ${res.total_redactions} redactions.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const activeEvidence = useMemo(
    () => state.evidence.find((e) => e.id === selectedEvidenceId) ?? state.evidence[0] ?? null,
    [state.evidence, selectedEvidenceId],
  );

  const filteredSessions = useMemo(() => {
    const q = sessionFilter.trim().toLowerCase();
    if (!q) return state.sessions;
    return state.sessions.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q) ||
        s.source_label.toLowerCase().includes(q) ||
        s.branch.toLowerCase().includes(q),
    );
  }, [state.sessions, sessionFilter]);

  const activeSession = useMemo(
    () => filteredSessions.find((s) => s.id === selectedSessionId) ?? filteredSessions[0] ?? null,
    [filteredSessions, selectedSessionId],
  );

  const totalCollisions = useMemo(
    () => state.worktrees.reduce((acc, w) => acc + w.colliding_ids.length, 0),
    [state.worktrees],
  );

  const c = state.certainty;

  return (
    <div className="lvs-root" data-screen={screenId}>
      <header className="lvs-header">
        <Link to={'/p/' + encodeURIComponent(projectParam) + '/planning'} className="lvs-btn">
          ← Back to Planning
        </Link>
        <div>
          <h1 className="lvs-title">
            {state.project_name} · Living Vision Sync
          </h1>
          <div className="lvs-sub">
            {state.canonical_root} · PRD {state.prd_revision} · Spec {state.spec_revision} · Propose-only T1 → T2
          </div>
        </div>
        <ScreenChip n={screenId} />
        <Pill tone={c.total >= 85 ? 'ok' : c.total >= 65 ? 'warn' : 'mute'} label={`${c.total}% · ${c.band}`} />
        <button
          type="button"
          className="lvs-btn"
          data-does="Opens the command palette (Cmd/Ctrl+K) to jump to any screen or session"
          data-feature="F840"
          onClick={openPalette}
        >
          ⌘K Search
        </button>
      </header>

      <nav className="lvs-tabs" role="tablist" aria-label="Living Vision Sync views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'hub'}
          className="lvs-tab"
          data-does="Opens S90 Living Vision Hub with certainty meter, T1 proposals and contradiction resolver"
          data-feature="F822"
          onClick={() => setTab('hub')}
        >
          S90 · Living Vision Hub
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'sessions'}
          className="lvs-tab"
          data-does="Opens S91 Session Connectors, historical backfill scanner and privacy redaction audit"
          data-feature="F828"
          onClick={() => setTab('sessions')}
        >
          S91 · Sessions &amp; Backfill ({state.connectors.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'canvas'}
          className="lvs-tab"
          data-does="Opens S92 Live Canvas Watcher, worktree F-ID collision guard and MCP hooks"
          data-feature="F833"
          onClick={() => setTab('canvas')}
        >
          S92 · Canvas &amp; Worktrees ({totalCollisions} collisions)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mobile'}
          className="lvs-tab"
          data-does="Opens S93 Mobile 390px triage, 1024px rail and deterministic RLVR certificate gate"
          data-feature="F838"
          onClick={() => setTab('mobile')}
        >
          S93 · Mobile &amp; RLVR Gate
        </button>
      </nav>

      {error ? (
        <div className="lvs-body" role="alert">
          <div className="lvs-card">{error}</div>
        </div>
      ) : null}

      {tab === 'hub' ? (
        <main className="lvs-body">
          <div className="lvs-grid-2">
            <section className="lvs-card" data-feature="F822">
              <h2>North-Star Vision Goal</h2>
              <p>{state.vision_goal}</p>
              <div className="lvs-sub">
                Accepted baseline ({state.prd_revision}). AI sessions never mutate this text directly; every update enters the T1 Delta Queue below.
              </div>
            </section>

            <section className="lvs-card" data-feature="F823">
              <div className="lvs-meter-head">
                <h2>Vision Certainty Meter (GV-SYNC-01)</h2>
                <span className="lvs-score" data-testid="certainty-score">
                  {c.total}%
                </span>
              </div>
              <div className="lvs-pillars">
                <div className="lvs-pillar">
                  <strong>Decisions</strong>
                  <span className="lvs-mono">
                    {c.decision_pts}/{c.decision_max} ({c.confirmed_decisions}/{c.total_decisions})
                  </span>
                  <span className="lvs-pillar-bar">
                    <span className="lvs-pillar-fill" style={{ width: `${Math.round((c.decision_pts / c.decision_max) * 100)}%` }} />
                  </span>
                </div>
                <div className="lvs-pillar">
                  <strong>Requirements</strong>
                  <span className="lvs-mono">
                    {c.requirement_pts}/{c.requirement_max} ({c.grounded_requirements}/{c.total_requirements})
                  </span>
                  <span className="lvs-pillar-bar">
                    <span className="lvs-pillar-fill" style={{ width: `${Math.round((c.requirement_pts / c.requirement_max) * 100)}%` }} />
                  </span>
                </div>
                <div className="lvs-pillar">
                  <strong>Canvas UI</strong>
                  <span className="lvs-mono">
                    {c.canvas_pts}/{c.canvas_max} ({c.synced_boards}/{c.total_boards})
                  </span>
                  <span className="lvs-pillar-bar">
                    <span className="lvs-pillar-fill" style={{ width: `${Math.round((c.canvas_pts / c.canvas_max) * 100)}%` }} />
                  </span>
                </div>
                <div className="lvs-pillar">
                  <strong>Hygiene</strong>
                  <span className="lvs-mono">
                    {c.hygiene_pts}/{c.hygiene_max} ({c.open_contradictions} cnf · {c.pending_proposals} t1)
                  </span>
                  <span className="lvs-pillar-bar">
                    <span className="lvs-pillar-fill" style={{ width: `${Math.round((c.hygiene_pts / c.hygiene_max) * 100)}%` }} />
                  </span>
                </div>
              </div>
            </section>
          </div>

          <section className="lvs-card" data-feature="F824">
            <h2>Propose-Only T1 → T2 Delta Queue</h2>
            {state.proposals.map((p) => (
              <article key={p.id} className="lvs-proposal" data-testid={'proposal-' + p.id}>
                <div className="lvs-meter-head">
                  <strong>
                    {p.id} · {p.target_label} ({p.target_id})
                  </strong>
                  <Pill
                    tone={p.status === 'accepted_t2' ? 'ok' : p.status === 'forked_what_if' ? 'warn' : 'mute'}
                    label={
                      p.status === 'accepted_t2'
                        ? 'Accepted (T2)'
                        : p.status === 'forked_what_if'
                          ? 'What-If Fork'
                          : 'Pending (T1)'
                    }
                  />
                </div>
                <div>{p.summary}</div>
                <div className="lvs-diff">
                  {p.before_line}
                  {'\n'}
                  {p.after_line}
                </div>
                <div className="lvs-sub">
                  {p.source} · {p.evidence_id} · {p.impact}
                </div>
                <div className="lvs-actions">
                  <button
                    type="button"
                    className="lvs-btn primary"
                    disabled={busy === p.id || p.status === 'accepted_t2'}
                    data-does={'Accepts T1 proposal ' + p.id + ' into accepted T2 state with 1-step Undo'}
                    data-feature="F824"
                    onClick={() => void handleAccept(p.id)}
                  >
                    Accept (T2)
                  </button>
                  <button
                    type="button"
                    className="lvs-btn"
                    disabled={busy === p.id || p.status === 'accepted_t2' || p.status === 'forked_what_if'}
                    data-does={'Forks T1 proposal ' + p.id + ' as a non-mutating What-If branch'}
                    data-feature="F824"
                    onClick={() => void handleFork(p.id)}
                  >
                    Fork as What-If
                  </button>
                  <button
                    type="button"
                    className="lvs-btn"
                    disabled={busy === p.id || p.status === 'pending_t1'}
                    data-does={'Reverts ' + p.id + ' in one step back to Pending T1'}
                    data-feature="F824"
                    onClick={() => void handleUndo(p.id)}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    className="lvs-btn"
                    data-does={'Inspects verbatim scrubbed evidence span ' + p.evidence_id + ' in the provenance drawer'}
                    data-feature="F826"
                    onClick={() => setSelectedEvidenceId(p.evidence_id)}
                  >
                    Inspect {p.evidence_id}
                  </button>
                </div>
              </article>
            ))}
          </section>

          <div className="lvs-grid-2">
            <section className="lvs-card" data-feature="F825">
              <h2>Contradiction Resolver</h2>
              {state.contradictions.map((cnf) => (
                <article key={cnf.id} className="lvs-conflict" data-testid={'conflict-' + cnf.id}>
                  <div className="lvs-meter-head">
                    <strong>
                      {cnf.id} · {cnf.target_id}
                    </strong>
                    <Pill tone={cnf.resolved ? 'ok' : 'bad'} label={cnf.resolved ? 'Resolved' : 'Open (-5 pts)'} />
                  </div>
                  <div className="lvs-sub">
                    <b>Accepted:</b> {cnf.accepted_claim} ({cnf.accepted_source})
                  </div>
                  <div className="lvs-sub">
                    <b>Session claim:</b> {cnf.conflict_claim} ({cnf.conflict_source})
                  </div>
                  <div className="lvs-actions">
                    <button
                      type="button"
                      className="lvs-btn primary"
                      disabled={busy === cnf.id || cnf.resolved}
                      data-does={'Resolves ' + cnf.id + ' by keeping the accepted decision'}
                      data-feature="F825"
                      onClick={() => void handleResolve(cnf.id, 'keep_accepted')}
                    >
                      Keep accepted
                    </button>
                    <button
                      type="button"
                      className="lvs-btn"
                      disabled={busy === cnf.id || cnf.resolved}
                      data-does={'Resolves ' + cnf.id + ' by adopting the new session claim'}
                      data-feature="F825"
                      onClick={() => void handleResolve(cnf.id, 'adopt_new')}
                    >
                      Adopt new claim
                    </button>
                    <button
                      type="button"
                      className="lvs-btn"
                      disabled={busy === cnf.id || cnf.resolved}
                      data-does={'Resolves ' + cnf.id + ' by parking the new claim as a What-If fork'}
                      data-feature="F825"
                      onClick={() => void handleResolve(cnf.id, 'fork_what_if')}
                    >
                      Park What-If
                    </button>
                  </div>
                </article>
              ))}
            </section>

            <section className="lvs-card" data-feature="F826">
              <h2>Evidence Provenance Drawer</h2>
              {activeEvidence ? (
                <div className="lvs-row">
                  <div className="lvs-mono">
                    {activeEvidence.id} · {activeEvidence.session_id} · {activeEvidence.locator}
                  </div>
                  <div className="lvs-diff">{activeEvidence.quote}</div>
                  <div className="lvs-sub">
                    SHA-256: <span className="lvs-mono">{activeEvidence.quote_sha256.slice(0, 16)}</span> · Redactions applied: {activeEvidence.redacted_count}
                  </div>
                </div>
              ) : (
                <p className="lvs-sub">No evidence spans indexed yet.</p>
              )}
            </section>
          </div>

          <section className="lvs-card" data-feature="F827">
            <h2>Vision Evolution Timeline</h2>
            <table className="lvs-table">
              <thead>
                <tr>
                  <th>Revision</th>
                  <th>Certainty</th>
                  <th>Pillars</th>
                  <th>Source</th>
                  <th>Delta</th>
                </tr>
              </thead>
              <tbody>
                {state.timeline.map((row, idx) => (
                  <tr key={row.rev + ':' + idx}>
                    <td className="lvs-mono">{row.rev}</td>
                    <td className="lvs-mono">{row.certainty_pct}%</td>
                    <td className="lvs-mono">{row.pillars}</td>
                    <td>{row.source}</td>
                    <td>{row.delta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </main>
      ) : null}

      {tab === 'sessions' ? (
        <main className="lvs-body">
          <section className="lvs-card" data-feature="F828">
            <div className="lvs-meter-head">
              <h2>6-Source Session Connector Matrix</h2>
              <button
                type="button"
                className="lvs-btn primary"
                disabled={busy === 'scan'}
                data-does="Runs an idempotent historical backfill and live session scan with secret redaction"
                data-feature="F829"
                onClick={() => void handleBackfillScan()}
              >
                {busy === 'scan' ? 'Scanning…' : 'Run Idempotent Backfill Scan'}
              </button>
            </div>
            {scanSummary ? (
              <div className="lvs-sub" role="status" data-testid="scan-summary">
                {scanSummary}
              </div>
            ) : null}
            <table className="lvs-table">
              <thead>
                <tr>
                  <th>Connector</th>
                  <th>Source Pattern</th>
                  <th>Mode</th>
                  <th>Indexed</th>
                  <th>Cursor</th>
                </tr>
              </thead>
              <tbody>
                {state.connectors.map((conn) => (
                  <tr key={conn.id}>
                    <td>
                      <strong>{conn.label}</strong>
                    </td>
                    <td className="lvs-mono">{conn.path_pattern}</td>
                    <td>{conn.mode}</td>
                    <td className="lvs-mono">
                      {conn.sessions} sess · {conn.spans} spans
                    </td>
                    <td className="lvs-mono">{conn.cursor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="lvs-grid-2">
            <section className="lvs-card" data-feature="F830">
              <h2>Indexed Sessions &amp; Transcript Reader</h2>
              <input
                type="search"
                aria-label="Filter indexed sessions"
                placeholder="Filter by session ID, source, branch or topic…"
                value={sessionFilter}
                onChange={(e) => setSessionFilter(e.target.value)}
                className="lvs-btn"
              />
              {filteredSessions.map((ses) => (
                <div key={ses.id} className="lvs-row">
                  <div className="lvs-meter-head">
                    <strong>
                      {ses.id} · {ses.source_label}
                    </strong>
                    <span className="lvs-mono">{ses.branch}</span>
                  </div>
                  <div>{ses.title}</div>
                  <div className="lvs-actions">
                    <span className="lvs-mono">{ses.evidence_id}</span>
                    <button
                      type="button"
                      className="lvs-btn"
                      data-does={'Opens transcript excerpt for session ' + ses.id}
                      data-feature="F830"
                      onClick={() => setSelectedSessionId(ses.id)}
                    >
                      Read excerpt
                    </button>
                  </div>
                </div>
              ))}
              {activeSession ? (
                <div className="lvs-diff" data-testid="transcript-excerpt">
                  [{activeSession.id} · {activeSession.when}] {activeSession.transcript_excerpt}
                </div>
              ) : null}
            </section>

            <section className="lvs-card" data-feature="F831">
              <h2>Worktree Auto-Discovery &amp; Privacy Redaction Audit</h2>
              <div className="lvs-sub">
                Canonical repo root: <span className="lvs-mono">{state.canonical_root}</span> ({state.worktrees.length} linked worktrees)
              </div>
              <table className="lvs-table" data-feature="F832">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Scrubbed Output</th>
                    <th>Count</th>
                  </tr>
                </thead>
                <tbody>
                  {state.redaction_audit.map((r) => (
                    <tr key={r.rule}>
                      <td className="lvs-mono">{r.rule}</td>
                      <td className="lvs-mono">{r.after}</td>
                      <td>{r.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </main>
      ) : null}

      {tab === 'canvas' ? (
        <main className="lvs-body">
          <section className="lvs-card" data-feature="F834">
            <h2>Worktree Registry &amp; F### ID Collision Guard</h2>
            <table className="lvs-table">
              <thead>
                <tr>
                  <th>Worktree</th>
                  <th>Branch</th>
                  <th>Screens</th>
                  <th>Feature Range</th>
                  <th>Collision Status</th>
                </tr>
              </thead>
              <tbody>
                {state.worktrees.map((wt) => (
                  <tr key={wt.name}>
                    <td>
                      <strong>{wt.name}</strong>
                      <div className="lvs-mono">{wt.path}</div>
                    </td>
                    <td className="lvs-mono">
                      {wt.branch} · {wt.sync}
                    </td>
                    <td className="lvs-mono">{wt.screens}</td>
                    <td className="lvs-mono">{wt.f_range}</td>
                    <td>
                      <Pill
                        tone={wt.colliding_ids.length === 0 ? 'ok' : wt.state === 'bad' ? 'bad' : 'warn'}
                        label={
                          wt.colliding_ids.length === 0
                            ? '0 collisions'
                            : 'Collides: ' + wt.colliding_ids.join(', ')
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <div className="lvs-grid-2">
            <section className="lvs-card" data-feature="F833">
              <h2>Live Canvas Watcher &amp; Ticket/Contract Diff</h2>
              <p className="lvs-sub" data-feature="F835">
                Watches <code>docs/design/**/canvas-states.json</code> via FSEvents (&lt; 500 ms) and maps S##/F### IDs to derived contracts and checks without overwriting accepted revisions.
              </p>
              <div className="lvs-mono">
                Synced boards: {c.synced_boards}/{c.total_boards} · Grounded requirements: {c.grounded_requirements}/{c.total_requirements}
              </div>
            </section>

            <section className="lvs-card" data-feature="F836">
              <h2>Aside Browser Bridge &amp; MCP Hook Status</h2>
              <p className="lvs-sub" data-feature="F837">
                Bridges <code>AsideReviews/*/report.md</code> DOM findings into T1 proposals and accepts live pushes over <code>POST /api/projects/{projectParam}/sessions/scan</code>.
              </p>
              <div className="lvs-mono">MCP &amp; Aside hooks: Active · O_RDONLY external stores</div>
            </section>
          </div>
        </main>
      ) : null}

      {tab === 'mobile' ? (
        <main className="lvs-body">
          <div className="lvs-grid-2">
            <section className="lvs-card" data-feature="F838">
              <h2>390px Mobile Triage &amp; 1024px Rail</h2>
              <div className="lvs-actions" data-feature="F839">
                <button
                  type="button"
                  className="lvs-btn lvs-touch"
                  aria-pressed={railCollapsed}
                  data-does="Toggles the 1024px desktop rail between expanded and collapsed states"
                  data-feature="F839"
                  onClick={() => setRailCollapsed((v) => !v)}
                >
                  {railCollapsed ? 'Expand 1024px Rail' : 'Collapse 1024px Rail'}
                </button>
                <button
                  type="button"
                  className="lvs-btn lvs-touch"
                  data-does="Opens Cmd+K global search across screens and indexed sessions"
                  data-feature="F840"
                  onClick={openPalette}
                >
                  Search Sessions (⌘K)
                </button>
              </div>
              <div className="lvs-mobile-frame">
                <strong>390px Triage Card · {c.total}% Certainty</strong>
                <div className="lvs-sub">{state.proposals[0]?.summary ?? 'All T1 proposals triaged.'}</div>
                {state.proposals[0] ? (
                  <div className="lvs-actions">
                    <button
                      type="button"
                      className="lvs-btn primary lvs-touch"
                      disabled={state.proposals[0].status === 'accepted_t2'}
                      data-does="Accepts top T1 proposal from the 390px mobile triage card"
                      data-feature="F838"
                      onClick={() => void handleAccept(state.proposals[0]!.id)}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="lvs-btn lvs-touch"
                      disabled={state.proposals[0].status === 'accepted_t2' || state.proposals[0].status === 'forked_what_if'}
                      data-does="Forks top T1 proposal as What-If from the 390px mobile triage card"
                      data-feature="F838"
                      onClick={() => void handleFork(state.proposals[0]!.id)}
                    >
                      What-If
                    </button>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="lvs-card" data-feature="F841">
              <h2>Deterministic RLVR Certificate Gate</h2>
              <div className="lvs-row">
                <div>
                  <strong>Hard Certificate Pass:</strong>{' '}
                  <span className="lvs-mono">
                    {state.rlvr_hard_cert_pass} / {state.rlvr_tasks_verified} (100% verbatim EV- quote match)
                  </span>
                </div>
                <div>
                  <strong>Composite Reward (Dr. GRPO / DAPO):</strong>{' '}
                  <span className="lvs-mono">{(state.rlvr_composite_bp / 10000).toFixed(3)}</span>
                </div>
                <div className="lvs-sub">
                  Hard gate zeros reward on missing EV- IDs, fabricated non-substring quotes, direct T2 state mutation, or leaked secrets/home paths.
                </div>
              </div>
            </section>
          </div>
        </main>
      ) : null}
    </div>
  );
}
