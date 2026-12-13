import { useState } from 'react';
import { SPEKIN_HOME } from '../home-path';
import { StageLayout, type StageLayoutContext } from '../stage-layout/StageLayout';
import { StageWorkspace } from '../stage-layout/StageWorkspace';
import { STAGE_SCREEN, type StageSourceInfo } from '../stage-layout/stage-data';
import { demoReader, demoStageView } from '../stage-layout/demo-stage';

/** The native sample's files in the one shape: the sample files, no folder linked, no git. */
const nativeSampleView = { ...demoStageView('meranti-live', 'Meranti Live'), git: null, currentStage: 'frontend' };
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  isStageId,
  REAL_SAMPLE_PROJECT_ID,
  sampleData,
  type ContextItem,
  type SampleStage,
  type StageId,
} from '../data/source';
import { ChatPanel } from '../shell/ChatPanel';
import { StageBar } from '../shell/StageBar';
import { TopBar } from '../shell/TopBar';
import { Btn } from '../ui/Button';
import {
  HandOffFlowCard,
  InterviewErrorCard,
  InterviewLoadingCard,
  InterviewProgressBar,
  InterviewQuestionCard,
  InterviewSidebar,
  InterviewStartCard,
  PrdDocumentCard,
  type InterviewDecisionRow,
} from '../planning/PrdInterviewViews';
import {
  ContractsStatesShowcase,
  ContractsTable,
  DeploymentSummaryCard,
  FolderNotFoundBanner,
  PushConfirmDialog,
  ReleaseTimelineCard,
  SiteStatesShowcase,
  StageGateStrip,
  StageHead,
  type StageContractRow,
} from './RealStageViews';

// Second fictional sample project (/p/meranti-live/:stage) so S60 (live stages 04-08) and S63
// (PRD interview) have their own sample routes and are pixel-checked by the canvas gate without
// colliding with S35 on /p/meranti-yard. Uses sampleData.REAL_* from sample/parts/real.mjs.

import { openPalette } from '../workspace/Palette';
const {
  MODEL,
  PROJECT,
  STAGES,
  USAGE,
  REAL_ANSWERS,
  REAL_CONTRACTS,
  REAL_IDEA,
  REAL_PRD,
  REAL_RELEASES,
  REAL_STAGES_BUILD,
  REAL_STAGES_LIVE,
  REAL_STAGES_PLAN0,
  REAL_STAGES_PLAN5,
  REAL_STAGES_PLANP,
  REAL_STAGES_PLANA,
} = sampleData;

function stagesFrom(map: Record<string, [SampleStage['st'], string]>): SampleStage[] {
  return STAGES.map((s) => {
    const entry = map[s.id];
    return entry ? { ...s, st: entry[0], text: entry[1] } : s;
  });
}

const SAMPLE_C04_CHECKS = [
  { name: 'banner hidden at 2.9%', tone: 'ok' as const, kindLane: 'unit · UI', outcome: 'passed · 0.4 s' },
  { name: 'banner shows at 3.1%', tone: 'bad' as const, kindLane: 'harness · UI', outcome: 'failed · 4.8 s' },
  { name: 'threshold read from spec r3', tone: 'ok' as const, kindLane: 'property · Core', outcome: 'passed · 0.4 s' },
];

const SAMPLE_C04_LOG = `expect(banner).toBeVisible()
  received: hidden (overrun 3.1%, threshold 5%)
  at variance-banner.spec.ts:41
1 failed, 2 passed · commit 4f2a91c`;

const SAMPLE_ROWS: StageContractRow[] = REAL_CONTRACTS.map(([id, title, statusLabel, tone, checkCount, evidenceText]) => ({
  id,
  title,
  statusLabel,
  tone,
  checkCount,
  evidenceText,
  checks: id === 'C-04' ? SAMPLE_C04_CHECKS : [],
  failedLog: id === 'C-04' ? SAMPLE_C04_LOG : undefined,
}));

const SAMPLE_RELEASES = REAL_RELEASES.map(([version, dateCommit, notes]) => ({ version, dateCommit, notes }));

const SAMPLE_COMMITS = [
  { sha: '4f2a91c', subject: 'Read the alert threshold from spec r3' },
  { sha: 'b81d02e', subject: 'Export only the filtered rows' },
];

const SAMPLE_DECISIONS_4: InterviewDecisionRow[] = REAL_ANSWERS.map(([id, question, answer, decisionId]) => ({
  id,
  question,
  answer,
  decisionId,
  skipped: answer === 'Skipped',
}));

const SAMPLE_DECISIONS_5: InterviewDecisionRow[] = [
  ...SAMPLE_DECISIONS_4,
  { id: 'Q-05', question: 'Which formats must Export give?', answer: 'CSV and XLSX, filtered rows', decisionId: 'D-005', skipped: false },
];

const SAMPLE_PRD_SECTIONS = REAL_PRD.map(([n, heading, body]) => ({ n, heading, body }));

type PlanStep = 'start' | 'ask' | 'wait' | 'prd' | 'hand';

function sampleSegments(n: number): ('done' | 'skip' | 'cur' | '')[] {
  return Array.from({ length: 12 }, (_, i) => (i < n - 1 ? (i === 3 ? 'skip' : 'done') : i === n - 1 ? 'cur' : ''));
}

export function RealSampleShell({ stage: fixedStage }: { stage?: StageId } = {}) {
  const { stage: stageParam = 'frontend' } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();

  const stage: StageId = fixedStage ?? (isStageId(STAGES, stageParam) ? stageParam : 'frontend');
  const base = '/p/' + REAL_SAMPLE_PROJECT_ID + '/';

  const [expandedId, setExpandedId] = useState<string | null>('C-04');
  const [draft, setDraft] = useState('');
  const [lang, setLang] = useState<'en' | 'id'>('en');
  const [deployView, setDeployView] = useState<'main' | 'site'>(() => (search.get('view') === 'site' ? 'site' : 'main'));
  const [showPush, setShowPush] = useState(() => search.get('dialog') === 'push');
  const [overrideMode, setOverrideMode] = useState<'check' | 'maint'>('maint');
  const stepParam = search.get('step') as PlanStep | null;
  const [planStep, setPlanStep] = useState<PlanStep>(stepParam ?? 'start');
  const activePlanStep: PlanStep = stepParam ?? planStep;

  const isPlanning = stage === 'planning';
  const isDeploy = stage === 'deploy';
  const isGone = isDeploy && search.get('sim') === 'gone';
  const isSite = isDeploy && (deployView === 'site' || search.get('view') === 'site');

  const stages: SampleStage[] = isPlanning
    ? stagesFrom(
        activePlanStep === 'start'
          ? REAL_STAGES_PLAN0
          : activePlanStep === 'prd'
            ? REAL_STAGES_PLANP
            : activePlanStep === 'hand'
              ? REAL_STAGES_PLANA
              : REAL_STAGES_PLAN5,
      )
    : isDeploy
      ? stagesFrom(REAL_STAGES_LIVE)
      : stage === 'backend'
        ? stagesFrom({ ...REAL_STAGES_BUILD, backend: ['ring', 'No contracts yet'] })
        : stagesFrom(REAL_STAGES_BUILD);

  const displayProject = isPlanning
    ? { ...PROJECT, spec: activePlanStep === 'hand' ? 'r1' : 'none' }
    : { ...PROJECT, spec: 'r3' };

  const specStatus = isPlanning ? (activePlanStep === 'hand' ? 'draft' : 'yet') : 'accepted';

  const stageLabel =
    stage === 'frontend'
      ? 'Frontend'
      : stage === 'backend'
        ? 'Backend'
        : stage === 'integration'
          ? 'Integration'
          : stage === 'testing'
            ? 'Testing'
            : stage === 'deploy'
              ? 'Deployment'
              : 'Planning';

  const ctxItems: ContextItem[] = isDeploy
    ? ([
        ['doc', 'Releases', '3'],
        ['globe', 'Live site', 'up'],
      ] as unknown as ContextItem[])
    : [
        ['req', 'Spec', 'r3'],
        ['doc', `${stageLabel} contracts`, '5'],
      ];

  const chatPlaceholder = isDeploy
    ? 'Ask what changed since the last release…'
    : stage === 'backend'
      ? 'Ask about the Backend contracts…'
      : 'Ask about a contract or a failing check…';

  const renderDeployHead = (off = false) => (
    <StageHead
      title="08 Deployment"
      pillTone="ok"
      pillLabel="v1.2 · site up"
      subtitle="The site is checked each time this tab opens. Status first, then the releases, newest first."
      actions={
        <div className="rea-acts">
          <Btn
            label="Release notes"
            sm
            icon="doc"
            does="Opens the notes of the newest release, read from its tag message"
            feature="F645"
            onClick={() => undefined}
          />
          {off ? (
            <button
              type="button"
              className="sp-btn ghost sm"
              disabled
              title="Off until you relink the folder"
              data-does="Opens the linked folder in Finder; off while it is not at its path"
              data-feature="F647"
            >
              Open folder
            </button>
          ) : (
            <Btn label="Open folder" sm icon="link" does="Opens the linked folder in Finder" feature="F645" onClick={() => undefined} />
          )}
        </div>
      }
    />
  );

  const renderS60Main = () => {
    if (stage === 'backend') {
      return (
        <section className="spk-primary" aria-label="Backend">
          <div className="rea">
            <StageHead
              title="05 Backend"
              pillTone="mute"
              pillLabel="No contracts yet"
              subtitle="Three ways this page can look before it has rows. Each says what is true and what to do next."
              actions={
                <div className="rea-acts">
                  <Btn
                    label="Run all checks"
                    sm
                    cls="ink"
                    icon="check"
                    does="Asks your agent to run every check of this stage on the current commit; each result is stored as evidence with its commit, time and log"
                    feature="F640"
                    onClick={() => undefined}
                  />
                  <Btn
                    label="Open tickets"
                    sm
                    icon="list"
                    does="Opens the accepted tickets in Specification that these contracts come from"
                    feature="F637"
                    onClick={() => navigate('/p/meranti-yard/planning?artifact=tickets')}
                  />
                </div>
              }
            />
            <ContractsStatesShowcase
              onOpenBreakdown={() => navigate('/p/meranti-yard/planning?artifact=tickets')}
              onTryAgain={() => undefined}
            />
          </div>
        </section>
      );
    }

    if (isDeploy && isSite) {
      return (
        <section className="spk-primary" aria-label="Deployment">
          <div className="rea">
            <StageHead
              title="08 Deployment"
              pillTone="mute"
              pillLabel="site states"
              subtitle="Every answer the live check can give, the manual override, and a project with no release yet."
            />
            <SiteStatesShowcase
              mode={overrideMode}
              until="14 Dec 2026, 06:00"
              note="Database move, about 2 hours"
              onMode={setOverrideMode}
              onSave={() => {
                setDeployView('main');
                setSearch({});
              }}
              onCancel={() => {
                setDeployView('main');
                setSearch({});
              }}
              onLinkFolder={() => navigate('/')}
            />
          </div>
        </section>
      );
    }

    if (isDeploy) {
      return (
        <section className="spk-primary" aria-label="Deployment">
          <div className="rea">
            {isGone ? (
              <FolderNotFoundBanner path="~/Sites/meranti-yard" onRelink={() => setSearch({})} onUnlink={() => setSearch({})} />
            ) : null}
            {renderDeployHead(isGone)}
            <DeploymentSummaryCard
              hostLabel="meranti-yard.example · the address in this project’s settings"
              siteState="up"
              version="v1.2"
              versionSub="11 Dec 2026 · a1b2c3d · the newest version tag"
              mergesText="4 merges"
              mergesSub="merges to main do not count as deployed"
              linked
              folderMissing={isGone}
              folderText={isGone ? 'not found' : '2 commits not pushed'}
              folderSub={isGone ? 'commit and push are off until you relink' : 'main · 1 file uncommitted'}
              onSetStatus={() => setDeployView('site')}
              onPush={() => setShowPush(true)}
            />
            <ReleaseTimelineCard
              releases={SAMPLE_RELEASES}
              mergesRow={{ summary: '4 merges since v1.2: not a release', newest: 'newest 13 Dec, 09:58' }}
              autoMoveNote="Moved into Deployment by itself on 11 Dec, when tag v1.2 appeared. Nothing to press."
            />
            {showPush ? (
              <PushConfirmDialog
                branch="origin/main"
                commits={SAMPLE_COMMITS}
                uncommittedNote="1 uncommitted file stays on this computer. If the branch moved since this opened, nothing is sent and the dialog says so."
                onCancel={() => setShowPush(false)}
                onConfirm={() => setShowPush(false)}
              />
            ) : null}
          </div>
        </section>
      );
    }

    // Default: 04 Frontend (or integration/testing in sample)
    return (
      <section className="spk-primary" aria-label="Frontend">
        <div className="rea">
          <StageHead
            title="04 Frontend"
            pillTone="warn"
            pillLabel="3 of 5 contracts met"
            subtitle={
              <>
                Contracts come from the accepted tickets in Specification r3. Evidence is the result of each check, run by your agent on a
                commit. Nothing here is a mock-up: every row is read from <code>{'/api/projects/{id}/contracts'}</code>.
              </>
            }
            actions={
              <div className="rea-acts">
                <Btn
                  label="Run all checks"
                  sm
                  cls="ink"
                  icon="check"
                  does="Asks your agent to run every check of this stage on the current commit; each result is stored as evidence with its commit, time and log"
                  feature="F640"
                  onClick={() => undefined}
                />
                <Btn
                  label="Open tickets"
                  sm
                  icon="list"
                  does="Opens the accepted tickets in Specification that these contracts come from"
                  feature="F637"
                  onClick={() => navigate('/p/meranti-yard/planning?artifact=tickets')}
                />
              </div>
            }
          />
          <StageGateStrip
            gate={{
              passed: false,
              reasonCount: 2,
              detail: 'C-04 has a failing check on 4f2a91c. C-05 changed after its last run, so its evidence is stale.',
            }}
          />
          <ContractsTable
            ariaLabel="Frontend contracts"
            rows={SAMPLE_ROWS}
            expandedId={expandedId}
            onToggle={(id) => setExpandedId((cur) => (cur === id ? null : id))}
          />
        </div>
      </section>
    );
  };

  // Item 91: the native sample is a thin adapter of the shared stage layout; 04-08 open as S68-S72.
  // StageLayout puts the board id on the root as data-screen= (S63 for Planning, S66-S72 for the others).
  const screen = isPlanning ? 'S63' : STAGE_SCREEN[stage];
  const NATIVE_SAMPLE_SOURCE: StageSourceInfo = { kind: 'native', path: null, branch: 'No git', onLink: () => navigate(SPEKIN_HOME, { state: { dialog: 'link' } }) };
  const layoutContext: StageLayoutContext = {
    kind: 'native',
    source: NATIVE_SAMPLE_SOURCE,
    stage,
    stageName: stages.find((s) => s.id === stage)?.name ?? stage,
    view: nativeSampleView,
    reader: demoReader,
    openFiles: (folder = '') => navigate(base + stage + '?tab=files' + (folder ? '&folder=' + encodeURIComponent(folder) : '')),
    openFile: (path) => navigate(base + stage + '?file=' + encodeURIComponent(path)),
  };

  return (
    <StageLayout
      screen={screen}
      context={layoutContext}
      top={
      <TopBar
        screen={screen}
        source={NATIVE_SAMPLE_SOURCE}
        project={displayProject}
        usage={USAGE}
        save={{ status: 'saved', tone: 'ok', text: 'Saved 10:12' }}
        specStatus={specStatus}
        lang={lang}
        onLang={setLang}
        onOpenSwitcher={openPalette}
        onOpenIncrement={() => navigate('/p/meranti-yard/planning?artifact=pitch')}
        onOpenSpec={() => navigate('/p/meranti-yard/spec')}
        onOpenUsage={() => navigate('/p/meranti-yard/usage')}
        onOpenInbox={() => navigate('/p/meranti-yard/spec?inbox=1')}
      />
      }
      stageBar={
      <StageBar
        stages={stages}
        current={stage}
        onSwitch={(next) => {
          setDeployView('main');
          setShowPush(false);
          navigate(base + next);
        }}
        onReadiness={() => undefined}
      />
      }
    >
        {isPlanning ? (
          <>
            <ChatPanel
              title="Planning chat"
              sub="the interview"
              ctxItems={[
                ['doc', 'Idea', 'as typed'],
                ['doc', 'Decisions', '3'],
              ]}
              ctxFoot="The interview asks; you can also type here"
              placeholder="Type your own answer, or ask a question back…"
              draft={draft}
              model={MODEL}
              onResize={() => undefined}
              onRemoveCtx={() => undefined}
              onAddCtx={() => undefined}
              onDraftChange={setDraft}
              onOpenModel={() => navigate('/p/meranti-yard/usage')}
              onSend={() => setDraft('')}
            >
              {activePlanStep === 'start' ? (
                <p className="rea-chatempty">The interview starts when you press Start the interview.</p>
              ) : activePlanStep === 'ask' ? (
                <>
                  <div className="sp-ub">{REAL_IDEA}</div>
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin<em>your agent · interview</em>
                    </div>
                    <p>Four answered, one skipped. Next: Export.</p>
                  </div>
                </>
              ) : activePlanStep === 'wait' ? (
                <div className="sp-ub">Accept</div>
              ) : activePlanStep === 'prd' ? (
                <>
                  <div className="sp-ub">Enough, write the PRD</div>
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin<em>your agent · 41 s</em>
                    </div>
                    <p>PRD r1 is ready. One question is still open (OQ-01); it is listed in section 5.</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="sp-ub">Accept PRD r1</div>
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin<em>your agent · 33 s</em>
                    </div>
                    <p>Planning is ready. I drafted the spec from PRD r1: 9 requirements, 1 open question. It waits in Specification.</p>
                  </div>
                </>
              )}
            </ChatPanel>
            <section className="sp-main" aria-label="Planning">
              <div className="rea rea-iv">
                <div className="rea-ivmain">
                  {activePlanStep === 'start' ? (
                    <InterviewStartCard
                      projectName={PROJECT.name}
                      idea={REAL_IDEA}
                      onStart={() => {
                        setPlanStep('ask');
                        setSearch({ step: 'ask' });
                      }}
                      onEditIdea={() => undefined}
                    />
                  ) : activePlanStep === 'ask' ? (
                    <>
                      <InterviewProgressBar
                        current={5}
                        segments={sampleSegments(5)}
                        onEnough={() => {
                          setPlanStep('prd');
                          setSearch({ step: 'prd' });
                        }}
                      />
                      <InterviewQuestionCard
                        index={5}
                        question="Which formats must Export give?"
                        recommended="CSV and XLSX, only the filtered rows, with the spec revision in the file name."
                        alternatives={['CSV only', 'CSV, XLSX and PDF']}
                        nextDecisionId="D-005"
                        onAccept={() => {
                          setPlanStep('wait');
                          setSearch({ step: 'wait' });
                        }}
                        onSkip={() => {
                          setPlanStep('wait');
                          setSearch({ step: 'wait' });
                        }}
                      />
                    </>
                  ) : activePlanStep === 'wait' ? (
                    <>
                      <InterviewProgressBar
                        current={6}
                        segments={sampleSegments(6)}
                        onEnough={() => {
                          setPlanStep('prd');
                          setSearch({ step: 'prd' });
                        }}
                      />
                      <div className="rea-cols2">
                        <InterviewLoadingCard
                          questionNum={6}
                          decidedCount={4}
                          onStop={() => {
                            setPlanStep('ask');
                            setSearch({ step: 'ask' });
                          }}
                        />
                        <InterviewErrorCard
                          totalAnswers={5}
                          decidedCount={4}
                          skippedCount={1}
                          questionNum={6}
                          onTryAgain={() => {
                            setPlanStep('ask');
                            setSearch({ step: 'ask' });
                          }}
                          onOpenModels={() => navigate('/p/meranti-yard/usage')}
                        />
                      </div>
                    </>
                  ) : activePlanStep === 'prd' ? (
                    <PrdDocumentCard
                      revision={1}
                      decidedCount={4}
                      openCount={1}
                      sections={SAMPLE_PRD_SECTIONS}
                      nextQuestionNum={6}
                      onAccept={() => {
                        setPlanStep('hand');
                        setSearch({ step: 'hand' });
                      }}
                      onAskChange={() => undefined}
                      onBackToInterview={() => {
                        setPlanStep('ask');
                        setSearch({ step: 'ask' });
                      }}
                    />
                  ) : (
                    <HandOffFlowCard
                      revision={1}
                      onReviewSpec={() => navigate('/p/meranti-yard/spec')}
                      onOpenPrd={() => {
                        setPlanStep('prd');
                        setSearch({ step: 'prd' });
                      }}
                    />
                  )}
                </div>
                {activePlanStep !== 'start' ? (
                  <InterviewSidebar
                    decisions={activePlanStep === 'prd' || activePlanStep === 'hand' ? SAMPLE_DECISIONS_5 : SAMPLE_DECISIONS_4}
                    mode={activePlanStep === 'prd' ? 'prd' : activePlanStep === 'hand' ? 'hand' : 'asking'}
                    committedInFolder={activePlanStep === 'hand'}
                  />
                ) : null}
              </div>
            </section>
          </>
        ) : (
          <StageWorkspace
            summary={'Contracts from the accepted spec and the evidence of each check, on demand.'}
            tab={search.get('tab') ?? 'primary'}
            file={search.get('file')}
            folder={search.get('folder') ?? ''}
            onTab={(id) => navigate(base + stage + (id === 'primary' ? '' : '?tab=' + id))}
            onCloseFile={() => navigate(base + stage)}
            primary={{ label: isDeploy ? 'Deployment' : 'Contracts', icon: isDeploy ? 'globe' : 'check', feature: isDeploy ? 'F699' : 'F694', body: renderS60Main() }}
            chat={(about) => (
            <ChatPanel
              title={`${stageLabel} chat`}
              sub="this stage only"
              ctxItems={ctxItems}
              ctxFoot="Each stage keeps its own chat; Planning turns stay in Planning"
              placeholder={chatPlaceholder}
              draft={draft}
              model={MODEL}
              onResize={() => undefined}
              onRemoveCtx={() => undefined}
              onAddCtx={() => undefined}
              onDraftChange={setDraft}
              onOpenModel={() => navigate('/p/meranti-yard/usage')}
              onSend={() => setDraft('')}
            >
              {about}
              {isDeploy ? (
                <p className="rea-chatempty">No messages in Deployment yet. Ask what changed since v1.2, or for release notes.</p>
              ) : stage === 'backend' ? (
                <p className="rea-chatempty">No messages in Backend yet. Ask about a contract, an entity or a migration.</p>
              ) : (
                <>
                  <div className="sp-ub">Why is C-04 failing?</div>
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin<em>your agent · 12 s</em>
                    </div>
                    <p>The banner reads its threshold from an old constant (5%). Spec r3 says 3%. I can change it and run C-04 again.</p>
                  </div>
                </>
              )}
            </ChatPanel>
            )}
          />
        )}
    </StageLayout>
  );
}
