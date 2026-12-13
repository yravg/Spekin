import { useEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import type { PlanningArtifact } from '@spekin/contracts';
import { liveBundle } from '../delivery/live-bundle';
import type { LiveBundle } from '../delivery/live-bundle';
import type { LivePlanning } from '../planning/live-planning';
import type { StageId } from '../data/source';
import { Btn } from '../ui/Button';
import { PhoneDoc, PhoneExport, PhoneLoading, PhoneShell, PhoneState, type PhoneStage, type PhoneStageRow, type PhoneTab } from './PhoneStageTabs';
import { lastPhoneTab, rememberPhoneTab } from './SamplePhoneTabs';

// S61 for a real project (live mode): the same phone tabs over the project's own planning files and export.

/** A Markdown file as numbered sections: each heading and the first paragraph under it. */
export function sectionsOf(md: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  let head: string | null = null;
  let body: string[] = [];
  const flush = () => {
    if (head === null && !body.join('').trim()) return;
    const para = body.join('\n').trim().split(/\n\s*\n/)[0]?.replace(/\s*\n\s*/g, ' ').trim() ?? '';
    out.push([String(out.length + 1), head ?? 'Overview', para]);
  };
  for (const line of md.split('\n')) {
    const m = /^#{1,3}\s+(.*)$/.exec(line);
    if (m) {
      if (head !== null || body.join('').trim()) flush();
      head = m[1]!.trim();
      body = [];
    } else body.push(line);
  }
  flush();
  // A title heading with nothing under it adds nothing on a phone.
  return out.filter(([, , t], i) => t || i === out.length - 1).map(([, h, t], i) => [String(i + 1), h, t]);
}

const FILE: Partial<Record<PhoneTab, PlanningArtifact>> = { Interview: 'interview', Decisions: 'decisions', Pitch: 'pitch', Spec: 'spec' };

export function LivePhoneTabs(props: {
  projectId: string;
  projectName: string;
  stage: PhoneStage;
  tab: PhoneTab;
  stages: PhoneStageRow[];
  planning: LivePlanning;
  bundle?: LiveBundle;
}) {
  const { projectId, projectName, stage, tab, stages, planning } = props;
  const navigate = useNavigate();
  const plan = useSyncExternalStore(planning.subscribe, planning.state, planning.state);
  const [bundle] = useState(() => props.bundle ?? liveBundle(projectId, 'export'));
  const exp = useSyncExternalStore(bundle.subscribe, bundle.state, bundle.state);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (tab === 'Export') void bundle.load();
  }, [bundle, tab]);
  const base = '/p/' + encodeURIComponent(projectId) + '/';
  const go = (path: string) => {
    // The Interview tab of a real project is the interview itself, with its chat.
    const to = path === 'planning?artifact=interview' ? 'planning' : path;
    rememberPhoneTab(projectId, stage, to);
    navigate(base + to);
  };
  const switchStage = (id: StageId) => {
    const kept = id === 'planning' || id === 'spec' ? lastPhoneTab(projectId, id) : null;
    navigate(base + (kept ?? id));
  };

  const body = () => {
    if (tab === 'Tickets')
      return (
        <PhoneState
          title="No tickets yet"
          text="Tickets appear after you accept the breakdown proposal in Planning."
          action={<Btn label="Open the breakdown" cls="ink" does="Opens Planning, where the PRD hands into the spec and the ticket breakdown" feature="F652" onClick={() => navigate(base + 'planning')} />}
        />
      );
    if (tab === 'Records')
      return <PhoneState title="No records yet" text="ADRs and glossary terms appear here when the spec records them." action={<Btn label="Open the spec" cls="ink" does="Opens the Spec tab" feature="F652" onClick={() => go('spec')} />} />;
    if (tab === 'Export') {
      if (exp.at === 'loading' && !exp.view) return <PhoneLoading title="Export" />;
      if (exp.at === 'failed' && !exp.view)
        return <PhoneState error title="Could not load Export" text="The Spekin server did not answer. Nothing was changed." action={<Btn label="Try again" cls="ink" icon="history" does="Loads the export list again" feature="F652" onClick={() => void bundle.load()} />} />;
      const items = (exp.view?.items ?? []).map((i): [string, string, boolean] => [i.name, i.accepted_n ? 'r' + i.accepted_n + ' · accepted' : 'draft · not accepted', !!i.accepted_n && !i.left_out]);
      const manifest = exp.view?.manifest ?? null;
      const count = items.filter((i) => i[2]).length;
      return (
        <PhoneExport
          items={items}
          busy={exp.busy}
          ready={ready && manifest ? { file: 'spekin-export-' + projectId + '-' + manifest.manifest_id.slice(0, 8) + '.zip', files: count, size: 'zip' } : null}
          onPrepare={() => setReady(true)}
          onDownload={() => {
            void bundle.download();
            setReady(false);
          }}
          onShare={() => {
            const nav = navigator as Navigator & { share?: (d: { title: string; url: string }) => Promise<void> };
            if (nav.share) void nav.share({ title: projectName + ' export', url: location.href }).catch(() => undefined);
            else void bundle.download();
            setReady(false);
          }}
          onClose={() => setReady(false)}
        />
      );
    }
    const artifact = FILE[tab];
    if (!artifact) return null;
    if (plan.at === 'loading') return <PhoneLoading title={tab} />;
    const accepted = plan.accepted[artifact];
    const draft = plan.drafts[artifact];
    const text = draft?.text ?? accepted?.content ?? '';
    if (!text) {
      if (plan.at === 'failed')
        return <PhoneState error title={'Could not load ' + tab} text="The Spekin server did not answer. Nothing was changed." action={<Btn label="Try again" cls="ink" icon="history" does={'Loads the ' + tab.toLowerCase() + ' again'} feature="F652" onClick={() => void planning.load()} />} />;
      return <PhoneState title={'No ' + tab.toLowerCase() + ' yet'} text="Planning writes it; accept it there and it shows here." action={<Btn label="Open Planning" cls="ink" does="Opens 01 Planning" feature="F652" onClick={() => navigate(base + 'planning')} />} />;
    }
    const pill: [ 'ok' | 'warn', string] = accepted && accepted.content === text ? ['ok', 'Accepted r' + accepted.n] : ['warn', 'Draft'];
    return <PhoneDoc title={tab} pill={pill} sections={sectionsOf(text)} />;
  };
  return (
    <PhoneShell projectName={projectName} stage={stage} tab={tab} stages={stages} onSwitchStage={switchStage} onTab={go}>
      {body()}
    </PhoneShell>
  );
}

