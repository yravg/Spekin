import { Suspense, lazy, useState, type ReactElement } from 'react';
import { createBrowserRouter, Navigate, useParams, useSearchParams, type RouteObject } from 'react-router';
import { ProjectShell } from './shell/ProjectShell';
import { ProjectsHome } from './projects/ProjectsHome';
import { SignInScreen } from './auth/SignInScreen';
import { InterviewScreen } from './interview/InterviewScreen';
import { NotFound } from './shell/NotFound';
import { dataMode, isDemoProjectId, isSampleProjectId, REAL_SAMPLE_PROJECT_ID, SAMPLE_PROJECT_ID, type StageId } from './data/source';
import { RealSampleShell } from './stages/RealSampleShell';
import { LiveProjectsHome, type LiveHomeView } from './projects/LiveProjectsHome';
import { odOwnsHome, SPEKIN_HOME } from './home-path';
import { isLiveProject, LiveProjectShell, type LiveView } from './shell/LiveProjectShell';
import { AppFrame } from './workspace/Palette';
import { LinkedProjectScreen } from './linked/LinkedProjectScreen';
import { GATE_SAMPLE, GateScreen, sampleSignIn } from './auth/GateScreen';
import { livePeople, PeopleScreen, samplePeople } from './auth/PeopleScreen';
import { SessionGate } from './auth/SessionGate';
import { liveSetPassword, sampleSetPassword, SetPasswordScreen } from './auth/SetPasswordScreen';
import { SamplesHome } from './projects/SamplesHome';
import { useScope } from './auth/scope';
import { ShareRoute } from './shell/ShareRoute';
import { WorkspaceSettingsScreen } from './settings/WorkspaceSettingsScreen';
import { liveSettings, sampleSettings } from './data/settings';
const LivingVisionScreen = lazy(() =>
  import('./vision/LivingVisionScreen').then((m) => ({ default: m.LivingVisionScreen })),
);
const AiPlanningSkillsScreen = lazy(() =>
  import('./enterprise/AiPlanningSkillsScreen').then((m) => ({ default: m.AiPlanningSkillsScreen })),
);
const WorktreeGateScreen = lazy(() =>
  import('./enterprise/WorktreeGateScreen').then((m) => ({ default: m.WorktreeGateScreen })),
);
const EnterpriseGovernanceScreen = lazy(() =>
  import('./enterprise/EnterpriseGovernanceScreen').then((m) => ({ default: m.EnterpriseGovernanceScreen })),
);
const EnterpriseBillingLegalScreen = lazy(() =>
  import('./enterprise/EnterpriseBillingLegalScreen').then((m) => ({ default: m.EnterpriseBillingLegalScreen })),
);

function LazyScreen({ screen, children }: { screen: string; children: ReactElement }) {
  return <Suspense fallback={<div className="ap-root" data-screen={screen} />}>{children}</Suspense>;
}

// Routes follow the boards' "Where it lives" cards. Stage and artifact are in the path or query, never draft text (R-WF-11).
// "/" renders S27 Projects home (IMP-05); clicking a project opens /p/:project/:stage.
// Planning holds five boards on one route ("Where it lives" cards). The bare URL opens the project shell with its
// stage bar (audit F-08, owner 13 Dec 2026); ?artifact=decisions (S05), pitch (S06), tickets (S15) and ticket-<id>
// (S16) open that artifact there. The S04 add-feature interview opens only from "Add feature" (?artifact=feature).
export const ADD_FEATURE = 'feature';
function PlanningRoute() {
  const [search] = useSearchParams();
  return search.get('artifact') === ADD_FEATURE ? <InterviewScreen mode="ground" /> : <ProjectShell planningView />;
}

// Live mode (`npm run app`, card OD-A2): S27 lists the engine's projects and each opens in the live
// shell. The demo projects stay beside them (owner rule, 12 Dec 2026, replacing OD-A8's "not on this
// computer"): Meranti Yard opens the sample screens over the Rust server's seeded sample, and every other
// demo card opens its own project in the same S35 layout with its own bundled data (owner, 13 Dec 2026).
// Only a sample id with no data of its own (the new-project slug) still goes to Meranti Yard.
const live = dataMode() === 'api';
/** A sample id with no project data of its own (not Meranti Yard, Meranti Live or a demo card). */
const demoElsewhere = (id: string) =>
  live && id !== SAMPLE_PROJECT_ID && id !== REAL_SAMPLE_PROJECT_ID && !isDemoProjectId(id) && isSampleProjectId(id);
const DEMO_HOME = '/p/' + SAMPLE_PROJECT_ID + '/design';
/** S27, or S77 for a samples-only person (item 92): the demo projects only. Sample mode shows S77 at /?as=samples. */
function HomeRoute({ view }: { view: LiveHomeView & ('home' | 'all' | 'first') }) {
  const [search] = useSearchParams();
  const scope = useScope();
  if (live ? scope === 'samples' : search.get('as') === 'samples') return <SamplesHome />;
  return live ? <LiveProjectsHome key={view} initialView={view} /> : <ProjectsHome initialView={view} />;
}
const home = (view: LiveHomeView & ('home' | 'all' | 'first')) => <HomeRoute view={view} />;
// OD-C14 (D-OD-2 option a): in live mode OpenDesign's Home owns "/" and "/projects", so S27 lives at
// "/spekin". A link inside Spekin to "/" or "/projects" loads OpenDesign's page (a full load, not a route).
const odHome = odOwnsHome;
function LoadOdPage() {
  const path = window.location.pathname + window.location.search;
  window.location.replace(path);
  return null;
}
function ProjectRoute({ view, stage, children }: { view?: LiveView; stage?: StageId; children: ReactElement }) {
  const { project = '' } = useParams();
  if (project === REAL_SAMPLE_PROJECT_ID) return <RealSampleShell stage={stage} />;
  if (demoElsewhere(project)) return <Navigate to={DEMO_HOME} replace />;
  return isLiveProject(dataMode(), project) ? <LiveProjectShell view={view} stage={stage} /> : children;
}
/** A path under a project that names no screen. */
function Unmatched() {
  const { project = '' } = useParams();
  return demoElsewhere(project) ? <Navigate to={DEMO_HOME} replace /> : <NotFound />;
}
/** S62 sample gate (/sign-in): the sample person's code is the only right one; ?reason= shows the signed-out banner. */
function SampleGate() {
  const [search] = useSearchParams();
  const [submit] = useState(() => sampleSignIn());
  return <GateScreen submit={submit} host={GATE_SAMPLE.host} reason={search.get('reason')} onIn={() => window.location.assign('/')} />;
}
/** S62 People and access: the owner's list. Live mode reads the Rust server; the sample reads REAL_PEOPLE. */
function PeopleRoute() {
  const [source] = useState(() => (live ? livePeople : samplePeople()));
  return <PeopleScreen source={source} />;
}
/** S79 Workspace settings: LLM provider, API keys (write-only), coding hand-off and storage path. */
function SettingsRoute() {
  const [client] = useState(() => (live ? liveSettings : sampleSettings()));
  return <WorkspaceSettingsScreen client={client} />;
}
/** S76 Set a password: spends a one-time link (item 92 follow-up); outside the sign-in gate in live mode. */
function SetPasswordRoute() {
  const [submit] = useState(() => (live ? liveSetPassword : sampleSetPassword()));
  return <SetPasswordScreen submit={submit} host={live ? window.location.host : GATE_SAMPLE.host} />;
}
function LegalRoute() {
  const [search] = useSearchParams();
  const doc = search.get('doc') === 'privacy' ? 'privacy' : 'terms';
  return <LazyScreen screen="S84"><EnterpriseBillingLegalScreen key={doc} initialTab={doc} /></LazyScreen>;
}
const project = (element: ReactElement, options: { view?: LiveView; stage?: StageId } = {}) => <ProjectRoute {...options}>{element}</ProjectRoute>;

export const routes: RouteObject[] = [
  ...(odHome
    ? [
        { path: '/', element: <LoadOdPage /> },
        { path: '/projects', element: <LoadOdPage /> },
        { path: '/spekin', element: home('home') },
        { path: '/spekin/projects', element: home('all') },
      ]
    : [
        { path: '/', element: home('home') },
        { path: '/projects', element: home('all') },
        // OD-C15: OpenDesign's rail always links to "/spekin"; in this layout S27 is on "/".
        { path: '/spekin', element: <Navigate to="/" replace /> },
        { path: '/spekin/projects', element: <Navigate to="/projects" replace /> },
      ]),
  { path: '/welcome', element: home('first') },
  // Plan line 12 (S62): the sample /masuk retires in live mode and goes to the real gate; the demo keeps it.
  { path: '/masuk', element: live ? <Navigate to="/sign-in" replace /> : <SignInScreen page="signin" /> },
  // S62: in live mode a device that is signed in has nothing to do here; a device that is not sees the gate on any path.
  { path: '/sign-in', element: live ? <Navigate to={SPEKIN_HOME} replace /> : <SampleGate /> },
  { path: '/settings', element: <SettingsRoute /> },
  { path: '/settings/ai', element: <LazyScreen screen="S81"><AiPlanningSkillsScreen /></LazyScreen> },
  { path: '/settings/worktree', element: <LazyScreen screen="S82"><WorktreeGateScreen /></LazyScreen> },
  { path: '/settings/enterprise', element: <LazyScreen screen="S83"><EnterpriseGovernanceScreen /></LazyScreen> },
  { path: '/settings/brand', element: <LazyScreen screen="S83"><EnterpriseGovernanceScreen initialTab="brand" /></LazyScreen> },
  { path: '/settings/billing', element: <LazyScreen screen="S84"><EnterpriseBillingLegalScreen /></LazyScreen> },
  { path: '/pricing', element: <LazyScreen screen="S84"><EnterpriseBillingLegalScreen /></LazyScreen> },
  { path: '/legal', element: <LegalRoute /> },
  { path: '/settings/people', element: <PeopleRoute /> },
  { path: '/syarat', element: live ? <LazyScreen screen="S84"><EnterpriseBillingLegalScreen initialTab="terms" /></LazyScreen> : <SignInScreen page="terms" /> },
  { path: '/privasi', element: live ? <LazyScreen screen="S84"><EnterpriseBillingLegalScreen initialTab="privacy" /></LazyScreen> : <SignInScreen page="privacy" /> },
  // S04 is a demo screen in live mode too (gaps canvas parity, 12 Dec 2026): its states read the sample only.
  { path: '/new/interview', element: <InterviewScreen mode="new" /> },
  // S59 Linked project (approved 12 Dec 2026): a folder linked in place; ?stage= and ?file= pick the view.
  { path: '/l/:link', element: <LinkedProjectScreen /> },
  { path: '/p/:project/planning', element: project(<PlanningRoute />, { stage: 'planning' }) },
  { path: '/skills', element: live ? <LazyScreen screen="S81"><AiPlanningSkillsScreen initialTab="skills" /></LazyScreen> : <Navigate to={'/p/' + SAMPLE_PROJECT_ID + '/spec'} replace /> },
  { path: '/p/:project/testing/report', element: project(<ProjectShell reportView />, { stage: 'testing' }) },
  // S90-S93 Cross-Session Living Vision & Multi-Agent Artifact Sync (/p/:project/vision?tab=hub|sessions|canvas|mobile)
  { path: '/p/:project/vision', element: <LazyScreen screen="S90"><LivingVisionScreen /></LazyScreen> },
  { path: '/p/:project/:stage', element: project(<ProjectShell />) },
  // S14 Design system: kit and GAP register: /p/meranti-yard/design/system (tab and gap in the query)
  { path: '/p/:project/design/system', element: project(<ProjectShell designSystemView />, { stage: 'design' }) },
  // S25 Export (Markdown, zip, yravgbuilder): /p/meranti-yard/spec/export (format in the query).
  { path: '/p/:project/spec/export', element: project(<ProjectShell exportView />, { stage: 'spec' }) },
  // S19 ADRs and glossary: /p/meranti-yard/spec/records?type=glossary|adrs|propose|contradiction|stale
  { path: '/p/:project/spec/records', element: project(<ProjectShell recordsView />, { stage: 'spec' }) },
  // S36 Models and usage lives beside the work: /p/meranti-yard/usage?section=models|next|ledger|limits
  { path: '/p/:project/usage', element: project(<ProjectShell usageView />, { view: 'usage' }) },
  { path: '/p/:project/*', element: <Unmatched /> },
  { path: '*', element: <NotFound /> },
];

// AppFrame holds the Cmd/Ctrl+K command palette and the r=<number> screen link on every page.
// In live mode SessionGate puts the S62 sign-in gate in front of every page for a device that is not signed in.
export const router = createBrowserRouter(
  [
    { path: '/set-password', element: <SetPasswordRoute /> },
    { path: '/share/:token', element: <ShareRoute /> },
    ...(live ? [{ element: <SessionGate />, children: [{ element: <AppFrame />, children: routes }] }] : [{ element: <AppFrame />, children: routes }]),
  ],
);
