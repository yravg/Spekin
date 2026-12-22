import { StageHost } from '../stage-layout/StageHost';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { Contract, ContractsResponse, Evidence, LinkDetail, LinkSummary, OutgoingResponse, ReleasesResponse } from '@spekin/contracts';
import {
  checkLinkLive,
  commitLink,
  createLink,
  fetchContracts,
  fetchLink,
  fetchLinkOutgoing,
  fetchLinkReleases,
  fetchLinks,
  fetchLinkSummary,
  pickFolder,
  pushLink,
  relinkLink,
  runContractChecks,
  setLinkOverride,
  setProjectLink,
  unlinkLink,
} from '../data/api';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import type { PillTone } from '../data/source';
import { LiveRunChat } from '../shell/LiveChatParts';
import { Btn } from '../ui/Button';
import { LocalAutodeployCard, type AutodeployClient } from './LocalAutodeployCard';
import {
  ContractsTable,
  DeploymentSummaryCard,
  FolderNotFoundBanner,
  PushConfirmDialog,
  ReleaseTimelineCard,
  SkeletonLines,
  StageGateStrip,
  StageHead,
  type ReleaseRow,
  type SiteCheckState,
  type StageCheckRow,
  type StageContractRow,
} from './RealStageViews';

// S60 Live stages 04 to 08 for real projects (plan line 11; F636 to F647).
// Stages 04-07 read and run /api/projects/{id}/contracts; 08 Deployment reuses /api/links/{linkId}/...
// when a folder is linked, or shows "Link its folder" when unlinked.

const STAGE_META: Record<'frontend' | 'backend' | 'integration' | 'testing', { n: string; title: string; label: string }> = {
  frontend: { n: '04', title: '04 Frontend', label: 'Frontend' },
  backend: { n: '05', title: '05 Backend', label: 'Backend' },
  integration: { n: '06', title: '06 Integration', label: 'Integration' },
  testing: { n: '07', title: '07 Testing', label: 'Testing' },
};

function latestEvidenceFor(checkName: string, evidence: Evidence[]): Evidence | undefined {
  let best: Evidence | undefined;
  for (const e of evidence) {
    if (e.check !== checkName) continue;
    if (!best || e.at > best.at || (e.at === best.at && e.commit > best.commit)) best = e;
  }
  return best;
}

function fmtDuration(ms: number | bigint): string {
  const n = Number(ms);
  return n >= 1000 ? (n / 1000).toFixed(1) + ' s' : n + ' ms';
}

function fmtTime(sec: number | bigint): string {
  const n = Number(sec);
  if (!n) return 'just now';
  try {
    return new Date(n * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(n);
  }
}

function toStageRows(stage: 'frontend' | 'backend' | 'integration' | 'testing', data: ContractsResponse): StageContractRow[] {
  const matrixMap = new Map(data.matrix.map((m) => [`${m.contract}::${m.check}`, m.status]));
  const filtered: Contract[] =
    stage === 'testing'
      ? [...data.contracts]
      : data.contracts.filter((c) => (c.stage ?? 'backend') === stage);

  const rows: StageContractRow[] = filtered.map((c) => {
    const checks: StageCheckRow[] = c.checks.map((chk) => {
      const st = matrixMap.get(`${c.id}::${chk.name}`) ?? 'not_run';
      const ev = latestEvidenceFor(chk.name, data.evidence);
      const tone: StageCheckRow['tone'] = st === 'met' ? 'ok' : st === 'failing' ? 'bad' : st === 'stale' ? 'warn' : 'ring';
      const outcome = ev
        ? `${ev.result} · ${fmtDuration(ev.duration_ms)}`
        : 'not run';
      return {
        name: chk.name,
        tone,
        kindLane: `${chk.kind} · ${chk.owner === 'ui' ? 'UI' : chk.owner === 'core' ? 'Core' : 'Lead'}`,
        outcome,
        log: ev?.log,
      };
    });

    const statuses = c.checks.map((chk) => matrixMap.get(`${c.id}::${chk.name}`) ?? 'not_run');
    let statusLabel = 'Not run';
    let tone: PillTone = 'mute';
    if (statuses.includes('failing')) {
      statusLabel = 'Failing';
      tone = 'bad';
    } else if (statuses.includes('stale')) {
      statusLabel = 'Stale';
      tone = 'warn';
    } else if (statuses.length > 0 && statuses.every((s) => s === 'met')) {
      statusLabel = 'Met';
      tone = 'ok';
    }

    const latestEvs = c.checks
      .map((chk) => latestEvidenceFor(chk.name, data.evidence))
      .filter((e): e is Evidence => e !== undefined);
    latestEvs.sort((a, b) => Number(b.at) - Number(a.at));
    const topEv = latestEvs[0];
    const evidenceText =
      tone === 'warn'
        ? 'contract changed after its last run'
        : topEv
          ? `${topEv.commit} · ${fmtTime(topEv.at)} · ${fmtDuration(topEv.duration_ms)}`
          : 'not run yet';

    const failedCheck = checks.find((chk) => chk.tone === 'bad');
    return {
      id: c.id,
      title: c.title,
      statusLabel,
      tone,
      checkCount: c.checks.length,
      evidenceText,
      checks,
      failedLog: failedCheck?.log,
    };
  });

  if (stage === 'testing') {
    const rank = (t: PillTone) => (t === 'bad' ? 0 : t === 'warn' ? 1 : t === 'mute' ? 2 : 3);
    rows.sort((a, b) => rank(a.tone) - rank(b.tone));
  }
  return rows;
}

export function LiveContractsStage({
  project,
  stage,
  chat,
  banner,
  onStagesChanged,
}: {
  project: LiveProject;
  stage: 'frontend' | 'backend' | 'integration' | 'testing';
  chat: LiveChat;
  banner?: ReactNode;
  onStagesChanged?: () => void;
}) {
  const navigate = useNavigate();
  const meta = STAGE_META[stage];
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [data, setData] = useState<ContractsResponse>({ contracts: [], evidence: [], matrix: [] });
  const [errorDetail, setErrorDetail] = useState('');
  const [failCount, setFailCount] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [fullLogRow, setFullLogRow] = useState<StageContractRow | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    const timer = window.setTimeout(() => setShowSkeleton(true), 300);
    try {
      const res = await fetchContracts(project.id);
      if (res) setData(res);
      setFailCount(0);
      setState('ready');
    } catch (err) {
      setFailCount((c) => c + 1);
      setErrorDetail(err instanceof Error ? err.message : String(err));
      setState('error');
    } finally {
      window.clearTimeout(timer);
      setShowSkeleton(false);
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = toStageRows(stage, data);
  const metCount = rows.filter((r) => r.tone === 'ok').length;
  const failingRows = rows.filter((r) => r.tone === 'bad');
  const staleRows = rows.filter((r) => r.tone === 'warn');

  const pillTone: PillTone =
    rows.length === 0 ? 'mute' : metCount === rows.length ? 'ok' : failingRows.length > 0 ? 'bad' : 'warn';
  const pillLabel =
    rows.length === 0
      ? 'No contracts yet'
      : metCount === rows.length
        ? `${metCount} of ${rows.length} met`
        : `${metCount} of ${rows.length} contracts met`;

  const runOne = async (contractId: string) => {
    setRunningId(contractId);
    try {
      const updated = await runContractChecks(project.id, { contract_id: contractId });
      setData(updated);
      onStagesChanged?.();
    } catch (err) {
      setErrorDetail(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningId(null);
    }
  };

  const runAll = async () => {
    setRunningAll(true);
    try {
      const updated = await runContractChecks(project.id, { stage });
      setData(updated);
      onStagesChanged?.();
    } catch (err) {
      setErrorDetail(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningAll(false);
    }
  };

  const reasons: string[] = [];
  for (const r of failingRows) reasons.push(`${r.id} has a failing check.`);
  for (const r of staleRows) reasons.push(`${r.id} changed after its last run, so its evidence is stale.`);

  const base = '/p/' + encodeURIComponent(project.id);

  return (
    <>
      <LiveRunChat
        scope="design"
        chat={chat}
        projectId={project.id}
        title={`${meta.label} chat`}
        sub="this stage only"
        placeholder={`Ask about the ${meta.label} contracts…`}
        intro={`No messages in ${meta.label} yet. Ask about a contract or a failing check.`}
        onSubmit={(text) => chat.send(text)}
        onResend={(text) => void chat.send(text)}
      />
      <StageHost label={meta.label} banner={banner} primary={{ label: 'Contracts', icon: 'check', feature: 'F729' }}>
        <div className="rea">
          <StageHead
            title={meta.title}
            pillTone={pillTone}
            pillLabel={pillLabel}
            subtitle={
              <>
                Contracts come from the accepted specification. Evidence is the result of each check, run on demand on a commit. Every row is
                read from <code>/api/projects/{project.id}/contracts</code>.
              </>
            }
            actions={
              <div className="rea-acts">
                {runningAll || rows.length === 0 ? (
                  <button
                    type="button"
                    className="sp-btn ink sm"
                    disabled
                    data-does="Runs all checks of this stage once contracts exist"
                    data-feature="F640"
                  >
                    {runningAll ? 'Running checks…' : 'Run all checks'}
                  </button>
                ) : (
                  <Btn
                    label="Run all checks"
                    sm
                    cls="ink"
                    icon="check"
                    does="Asks your agent to run every check of this stage on the current commit; each result is stored as evidence with its commit, time and log"
                    feature="F640"
                    onClick={() => void runAll()}
                  />
                )}
                <Btn
                  label="Open tickets"
                  sm
                  icon="list"
                  does="Opens the accepted tickets in Specification that these contracts come from"
                  feature="F637"
                  onClick={() => navigate(base + '/planning?artifact=tickets')}
                />
              </div>
            }
          />

          {state === 'loading' && showSkeleton ? (
            <div className="rea-scard" data-feature="F642" aria-busy="true">
              <span className="rea-sk">Loading</span>
              <h3>Reading contracts…</h3>
              <SkeletonLines />
              <p className="rea-fine">Shown after 300 ms; rows replace it in place. The stage bar keeps its last status meanwhile.</p>
            </div>
          ) : state === 'error' ? (
            <div className="rea-scard" data-feature="F642" role="alert">
              <span className="rea-sk">Error</span>
              <h3>Could not read the contracts</h3>
              <p>
                {failCount >= 3
                  ? "Spekin's server is not answering. Is it running?"
                  : `${errorDetail || 'The Spekin server did not answer.'} Nothing was changed; your evidence is kept.`}
              </p>
              <Btn
                label="Try again"
                sm
                icon="history"
                does="Reads the contracts again (GET /api/projects/{id}/contracts)"
                feature="F642"
                onClick={() => void load()}
              />
            </div>
          ) : rows.length === 0 ? (
            <div className="rea-scard" data-feature="F642">
              <span className="rea-sk">Empty</span>
              <h3>No {meta.label} contracts yet</h3>
              {data.contracts.length > 0 ? (
                <>
                  <p>
                    Tickets for this project were assigned to other stages. Open tickets to reassign a lane to {meta.label}, or accept a new
                    breakdown.
                  </p>
                  <div className="rea-acts">
                    <Btn
                      label="Open tickets"
                      sm
                      cls="ink"
                      does="Opens the accepted tickets so you can see which stages have contracts"
                      feature="F642"
                      onClick={() => navigate(base + '/planning?artifact=tickets')}
                    />
                    <Btn
                      label="Open Specification"
                      sm
                      does="Opens Specification to review the accepted spec"
                      feature="F642"
                      onClick={() => navigate(base + '/spec')}
                    />
                  </div>
                </>
              ) : !project.idea.trim() ? (
                <>
                  <p>
                    Contracts are written when you accept a specification or ticket breakdown. Nothing saved in Spekin yet: plan it, or link
                    its folder.
                  </p>
                  <div className="rea-acts">
                    <Btn
                      label="Open Specification"
                      sm
                      cls="ink"
                      does="Opens Specification to review and accept the spec"
                      feature="F642"
                      onClick={() => navigate(base + '/spec')}
                    />
                    <Btn
                      label="Open Planning"
                      sm
                      does="Opens Planning to start or finish the PRD interview"
                      feature="F642"
                      onClick={() => navigate(base + '/planning')}
                    />
                  </div>
                </>
              ) : (
                <>
                  <p>
                    Contracts for {meta.label} appear after you accept a specification or a ticket breakdown that assigns work here.
                  </p>
                  <div className="rea-acts">
                    <Btn
                      label="Open Specification"
                      sm
                      cls="ink"
                      does="Opens Specification to review and accept the spec"
                      feature="F642"
                      onClick={() => navigate(base + '/spec')}
                    />
                    <Btn
                      label="Open tickets"
                      sm
                      does="Opens Planning tickets for this project"
                      feature="F642"
                      onClick={() => navigate(base + '/planning?artifact=tickets')}
                    />
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              {reasons.length > 0 ? (
                <StageGateStrip
                  gate={{
                    passed: false,
                    reasonCount: reasons.length,
                    detail: reasons.join(' '),
                  }}
                />
              ) : null}
              <ContractsTable
                ariaLabel={`${meta.label} contracts`}
                rows={rows}
                expandedId={expandedId}
                onToggle={(cid) => setExpandedId((cur) => (cur === cid ? null : cid))}
                onOpenFullLog={(row) => setFullLogRow(row)}
                onAskAgentFix={(row) => {
                  const text = `Fix failing checks in ${row.id} (${row.title}):\n${row.failedLog ?? 'No log excerpt.'}`;
                  void chat.send(text);
                }}
                onRunContract={(cid) => void runOne(cid)}
                runningId={runningId}
              />
              {fullLogRow ? (
                <div className="rea-scard" role="region" aria-label={`Full log for ${fullLogRow.id}`} data-feature="F639">
                  <div className="rea-sumh">
                    <b>{fullLogRow.id} · full log</b>
                    <span className="sp-fill" />
                    <Btn label="Close" sm cls="plain" does="Closes the log panel" feature="F639" onClick={() => setFullLogRow(null)} />
                  </div>
                  <pre className="rea-log">
                    {(fullLogRow.checks ?? [])
                      .map((c) => `[${c.name}] (${c.outcome})\n${c.log ?? '(no log)'}`)
                      .join('\n\n')}
                  </pre>
                </div>
              ) : null}
            </>
          )}
        </div>
      </StageHost>
    </>
  );
}

export function LiveDeploymentStage({
  project,
  chat,
  banner,
  autodeploy,
  onProjectUpdated,
}: {
  project: LiveProject;
  chat: LiveChat;
  banner?: ReactNode;
  autodeploy?: AutodeployClient;
  onProjectUpdated?: () => void;
}) {
  const [linkId, setLinkId] = useState<string | null>(project.linkId ?? null);
  const [detail, setDetail] = useState<LinkDetail | null>(null);
  const [summary, setSummary] = useState<LinkSummary | null>(null);
  const [releases, setReleases] = useState<ReleasesResponse | null>(null);
  const [siteState, setSiteState] = useState<SiteCheckState>('checking');
  const [siteDetail, setSiteDetail] = useState<string>('');
  const [siteSub, setSiteSub] = useState<string>('');
  const [showOverride, setShowOverride] = useState(false);
  const [overrideMode, setOverrideMode] = useState<'check' | 'maint'>('maint');
  const [overrideUntil, setOverrideUntil] = useState('');
  const [overrideNote, setOverrideNote] = useState('');
  const [showPush, setShowPush] = useState(false);
  const [outgoing, setOutgoing] = useState<OutgoingResponse | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [showCommit, setShowCommit] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [showLinker, setShowLinker] = useState(false);
  const [folderPath, setFolderPath] = useState('');
  const [existingLinks, setExistingLinks] = useState<{ id: string; name: string; path: string }[]>([]);
  const [linkErr, setLinkErr] = useState<string | null>(null);

  useEffect(() => {
    setLinkId(project.linkId ?? null);
  }, [project.linkId]);

  const loadLinked = useCallback(async (lid: string) => {
    setSiteState('checking');
    try {
      const [d, s, r] = await Promise.all([fetchLink(lid), fetchLinkSummary(lid), fetchLinkReleases(lid)]);
      setDetail(d);
      setSummary(s);
      setReleases(r);
      // Check live site once when Deployment tab opens (S60 owner rule).
      if (d?.entry.link.hosting?.url) {
        try {
          const hosting = await checkLinkLive(lid);
          const st = hosting.status || 'down';
          const ms = Number(hosting.response_ms);
          if (hosting.override_status) {
            setSiteState('maint');
            setSiteSub(`set by you · the check says ${st}`);
          } else if (st === 'up') {
            setSiteState('up');
            setSiteDetail(ms > 0 ? `${ms} ms` : 'ok');
            setSiteSub('checked just now, when this tab opened');
          } else if (st === 'slow') {
            setSiteState('slow');
            setSiteDetail(ms > 0 ? `${(ms / 1000).toFixed(1)} s` : '> 2 s');
            setSiteSub('answered, but over 2 s · checked just now');
          } else {
            setSiteState('down');
            setSiteDetail('no answer in 10 s');
            setSiteSub('checked just now');
          }
        } catch {
          setSiteState('down');
          setSiteDetail('no answer in 10 s');
          setSiteSub('checked just now');
        }
      } else {
        setSiteState('down');
        setSiteDetail('No site address set');
        setSiteSub('set a live URL in the linked folder settings');
      }
    } catch {
      setSiteState('down');
    }
  }, []);

  useEffect(() => {
    if (linkId) void loadLinked(linkId);
  }, [linkId, loadLinked]);

  const openLinker = async () => {
    setShowLinker(true);
    setLinkErr(null);
    try {
      const list = await fetchLinks();
      setExistingLinks(list.map((e) => ({ id: e.link.id, name: e.link.name, path: e.link.path })));
    } catch {
      setExistingLinks([]);
    }
  };

  // S60 Link from the top bar's "No folder linked" chip (Aside review, 14 Dec): ?link=1 opens this attach dialog once.
  const [search, setSearch] = useSearchParams();
  const linkAsked = search.get('link') === '1';
  useEffect(() => {
    if (!linkAsked) return;
    const next = new URLSearchParams(search);
    next.delete('link');
    setSearch(next, { replace: true });
    if (!linkId) void openLinker();
    // openLinker only reads the links list; it runs once per ?link=1.
  }, [linkAsked]);

  const attachExisting = async (lid: string) => {
    setLinkErr(null);
    try {
      await setProjectLink(project.id, { link_id: lid });
      setLinkId(lid);
      setShowLinker(false);
      onProjectUpdated?.();
    } catch (err) {
      setLinkErr(err instanceof Error ? err.message : String(err));
    }
  };

  const linkNewFolder = async () => {
    if (!folderPath.trim()) return;
    setLinkErr(null);
    try {
      const created = await createLink({ path: folderPath.trim(), name: project.name });
      await setProjectLink(project.id, { link_id: created.entry.link.id });
      setLinkId(created.entry.link.id);
      setShowLinker(false);
      onProjectUpdated?.();
    } catch (err) {
      setLinkErr(err instanceof Error ? err.message : String(err));
    }
  };

  const openPushConfirm = async () => {
    if (!linkId) return;
    setPushError(null);
    try {
      const out = await fetchLinkOutgoing(linkId);
      setOutgoing(out);
      setShowPush(true);
    } catch (err) {
      setPushError(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmPush = async () => {
    if (!linkId || !outgoing) return;
    setPushBusy(true);
    setPushError(null);
    try {
      const branch = detail?.git?.branch || 'main';
      await pushLink(linkId, branch, outgoing.commits.length);
      setShowPush(false);
      await loadLinked(linkId);
    } catch (err) {
      setPushError(err instanceof Error ? err.message : String(err));
    } finally {
      setPushBusy(false);
    }
  };

  const saveOverride = async () => {
    if (!linkId) return;
    try {
      await setLinkOverride(linkId, overrideMode === 'maint' ? 'maintenance' : null);
      setShowOverride(false);
      await loadLinked(linkId);
    } catch {
      setShowOverride(false);
    }
  };

  const submitCommit = async () => {
    if (!linkId || !commitMsg.trim()) return;
    try {
      await commitLink(linkId, commitMsg.trim());
      setCommitMsg('');
      setShowCommit(false);
      await loadLinked(linkId);
    } catch {
      setShowCommit(false);
    }
  };

  const handleRelink = async () => {
    if (!linkId) return;
    try {
      const picked = await pickFolder();
      if (picked.path) {
        await relinkLink(linkId, picked.path);
        await loadLinked(linkId);
      }
    } catch {
      // user cancelled or picker unavailable
    }
  };

  const handleUnlink = async () => {
    if (!linkId) return;
    try {
      await setProjectLink(project.id, {});
      await unlinkLink(linkId).catch(() => undefined);
      setLinkId(null);
      setDetail(null);
      setSummary(null);
      setReleases(null);
      onProjectUpdated?.();
    } catch {
      // ignore
    }
  };

  const folderMissing = detail ? !detail.entry.present : false;
  const relRows: ReleaseRow[] = (releases?.releases ?? []).map((r) => ({
    version: r.tag,
    dateCommit: `${fmtTime(r.date)} · ${r.commit.slice(0, 7)}`,
    notes: r.notes || r.tag,
  }));
  const latestVer = relRows[0]?.version ?? 'none';
  const headPillLabel = !linkId
    ? 'No folder linked'
    : relRows.length > 0
      ? `${latestVer} · site ${siteState === 'up' ? 'up' : siteState}`
      : 'No release yet';
  const headPillTone: PillTone = !linkId ? 'mute' : relRows.length > 0 && siteState === 'up' ? 'ok' : 'warn';

  return (
    <>
      <LiveRunChat
        scope="design"
        chat={chat}
        projectId={project.id}
        title="Deployment chat"
        sub="this stage only"
        placeholder="Ask what changed since the last release…"
        intro="No messages in Deployment yet. Ask what changed since the last release, or for release notes."
        onSubmit={(text) => chat.send(text)}
        onResend={(text) => void chat.send(text)}
      />
      {/* Its own tab is Releases (status, releases, push); the shared part beside it is Deployment (Aside re-test, 14 Dec). */}
      <StageHost label="Deployment" primary={{ label: 'Releases', icon: 'flag', feature: 'F734' }}>
        {banner}
        <div className="rea">
          {folderMissing && detail ? (
            <FolderNotFoundBanner path={detail.entry.link.path} onRelink={() => void handleRelink()} onUnlink={() => void handleUnlink()} />
          ) : null}

          <StageHead
            title="08 Deployment"
            pillTone={headPillTone}
            pillLabel={headPillLabel}
            subtitle="The site is checked each time this tab opens. Status first, then the releases, newest first."
            actions={
              <div className="rea-acts">
                {linkId ? (
                  <Btn
                    label="Check now"
                    sm
                    icon="globe"
                    does="Checks the live site once more"
                    feature="F643"
                    onClick={() => void loadLinked(linkId)}
                  />
                ) : (
                  <Btn
                    label="Link its folder"
                    sm
                    cls="ink"
                    icon="link"
                    does="Opens Link a folder for this project; nothing is copied"
                    feature="F645"
                    onClick={() => void openLinker()}
                  />
                )}
              </div>
            }
          />

          {!linkId ? (
            <div className="rea-scard" data-feature="F645">
              <span className="rea-sk">No folder linked</span>
              <h3>Link a folder to track releases and push</h3>
              <p>
                Your own project has no folder linked yet, so Spekin cannot read version tags or push commits. Link an existing folder on this
                computer; nothing is copied.
              </p>
              <div className="rea-acts">
                <Btn
                  label="Link its folder"
                  sm
                  cls="ink"
                  icon="link"
                  does="Opens Link a folder for this project; nothing is copied"
                  feature="F645"
                  onClick={() => void openLinker()}
                />
              </div>
            </div>
          ) : (
            <>
              <DeploymentSummaryCard
                hostLabel={detail?.entry.link.hosting?.url ?? 'no live address set yet'}
                siteState={siteState}
                siteDetail={siteDetail}
                siteSub={siteSub}
                version={latestVer}
                versionSub={relRows[0]?.dateCommit ?? 'no version tag yet'}
                mergesText={detail?.git ? `${Number(detail.git.ahead)} ahead` : '0 merges'}
                mergesSub="merges to main do not count as deployed"
                linked
                folderMissing={folderMissing}
                folderText={
                  folderMissing
                    ? 'not found'
                    : detail?.git
                      ? `${Number(detail.git.ahead)} commits not pushed`
                      : 'linked'
                }
                folderSub={
                  folderMissing
                    ? 'commit and push are off until you relink'
                    : detail?.git
                      ? `${detail.git.branch} · ${detail.git.files.length} files uncommitted`
                      : detail?.entry.link.path ?? ''
                }
                onCheckNow={() => void loadLinked(linkId)}
                onSetStatus={() => setShowOverride(true)}
                onCommit={() => setShowCommit(true)}
                onPush={() => void openPushConfirm()}
              />
              <LocalAutodeployCard
                linkId={linkId}
                projectName={project.name}
                folderPresent={!folderMissing}
                {...(autodeploy ? { client: autodeploy } : {})}
                onDeployed={() => void loadLinked(linkId)}
              />
              <ReleaseTimelineCard
                releases={relRows}
                mergesRow={
                  detail?.git && Number(detail.git.ahead) > 0 && relRows.length > 0
                    ? {
                        summary: `${Number(detail.git.ahead)} commits since ${latestVer}: not a release`,
                        newest: 'on main',
                      }
                    : null
                }
                emptyMergesCount={summary?.uncommitted != null ? Number(summary.uncommitted) : 0}
              />
            </>
          )}

          {showLinker ? (
            <div className="rea-scard" role="dialog" aria-label="Link its folder" data-feature="F645">
              <div className="rea-sumh">
                <b>Link a folder to {project.name}</b>
                <span>nothing is copied; Spekin reads the folder in place</span>
              </div>
              {existingLinks.length > 0 ? (
                <div className="rea-acts">
                  {existingLinks.map((l) => (
                    <Btn
                      key={l.id}
                      label={`Use ${l.name}`}
                      sm
                      does={`Attaches linked folder ${l.name} to this project`}
                      feature="F645"
                      onClick={() => void attachExisting(l.id)}
                    />
                  ))}
                </div>
              ) : null}
              <label className="rea-fl">
                <span>Folder path</span>
                <input
                  className="rea-in"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="/path/to/your/project"
                />
              </label>
              {linkErr ? (
                <p className="rea-fine" role="alert">
                  {linkErr}
                </p>
              ) : null}
              <div className="rea-acts">
                <Btn
                  label="Choose in Finder"
                  sm
                  does="Opens the macOS folder picker"
                  feature="F645"
                  onClick={async () => {
                    try {
                      const p = await pickFolder();
                      if (p.path) setFolderPath(p.path);
                    } catch {
                      // picker unavailable
                    }
                  }}
                />
                <Btn label="Link folder" sm cls="ink" does="Links this folder to the project" feature="F645" onClick={() => void linkNewFolder()} />
                <Btn label="Cancel" sm cls="plain" does="Closes without linking" feature="F645" onClick={() => setShowLinker(false)} />
              </div>
            </div>
          ) : null}

          {showOverride ? (
            <div className="rea-pop" role="dialog" aria-label="Set status by hand" data-feature="F644">
              <div className="rea-sumh">
                <b>Set status by hand</b>
                <span>for planned work; the check keeps running underneath</span>
              </div>
              <div className="rea-seg" role="radiogroup" aria-label="Status">
                <button
                  type="button"
                  role="radio"
                  aria-checked={overrideMode === 'check'}
                  data-does="Clears the override; status comes from the live check again"
                  data-feature="F644"
                  onClick={() => setOverrideMode('check')}
                >
                  From the check
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={overrideMode === 'maint'}
                  data-does="Shows Planned maintenance instead of Down until cleared"
                  data-feature="F644"
                  onClick={() => setOverrideMode('maint')}
                >
                  Planned maintenance
                </button>
              </div>
              <label className="rea-fl">
                <span>Until</span>
                <input className="rea-in" value={overrideUntil} onChange={(e) => setOverrideUntil(e.target.value)} placeholder="14 Dec 2026, 06:00" />
              </label>
              <label className="rea-fl">
                <span>Note</span>
                <input className="rea-in" value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} placeholder="Planned maintenance" />
              </label>
              <div className="rea-acts">
                <Btn label="Save" sm cls="ink" does="Saves the override" feature="F644" onClick={() => void saveOverride()} />
                <Btn label="Cancel" sm cls="plain" does="Closes without saving" feature="F644" onClick={() => setShowOverride(false)} />
              </div>
            </div>
          ) : null}

          {showCommit ? (
            <div className="rea-pop" role="dialog" aria-label="Commit changes" data-feature="F646">
              <div className="rea-sumh">
                <b>Commit changes</b>
                <span>nothing leaves this computer</span>
              </div>
              <label className="rea-fl">
                <span>Commit message</span>
                <input className="rea-in" value={commitMsg} onChange={(e) => setCommitMsg(e.target.value)} placeholder="Update build" />
              </label>
              <div className="rea-acts">
                <Btn label="Commit" sm cls="ink" does="Commits locally" feature="F646" onClick={() => void submitCommit()} />
                <Btn label="Cancel" sm cls="plain" does="Closes without committing" feature="F646" onClick={() => setShowCommit(false)} />
              </div>
            </div>
          ) : null}

          {showPush && outgoing ? (
            <PushConfirmDialog
              branch={detail?.git?.upstream || `origin/${detail?.git?.branch || 'main'}`}
              commits={outgoing.commits.map((c) => ({ sha: c.hash, subject: c.subject }))}
              uncommittedNote="Uncommitted files stay on this computer. If the branch moved since this opened, nothing is sent and the dialog says so."
              error={pushError}
              busy={pushBusy}
              onCancel={() => setShowPush(false)}
              onConfirm={() => void confirmPush()}
            />
          ) : null}
        </div>
      </StageHost>
    </>
  );
}
