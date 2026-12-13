import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useSample } from '../shell/demo-design';
import type { StageId } from '../data/source';
import { Btn } from '../ui/Button';
import { PhoneDoc, PhoneExport, PhoneLoading, PhoneShell, PhoneState, PhoneTickets, type PhoneStage, type PhoneStageRow, type PhoneTab } from './PhoneStageTabs';

// S61 over the sample (Meranti Yard). ?sim=empty|loading|error shows the tab's own state (F652), as ?sim=offline does on S35.
const LAST_TAB = 'spk.phoneTab.';

/** The tab a stage opens on: the last one used on this device, else its first. */
export function lastPhoneTab(projectId: string, stage: PhoneStage): string | null {
  try {
    return sessionStorage.getItem(LAST_TAB + projectId + '.' + stage);
  } catch {
    return null;
  }
}
export function rememberPhoneTab(projectId: string, stage: PhoneStage, path: string) {
  try {
    sessionStorage.setItem(LAST_TAB + projectId + '.' + stage, path);
  } catch {
    // Private mode: the stage opens on its first tab.
  }
}

export function SamplePhoneTabs(props: { projectId: string; projectName: string; stage: PhoneStage; tab: PhoneTab; stages: PhoneStageRow[] }) {
  const { projectId, projectName, stage, tab, stages } = props;
  // A demo card's project draws its own data on the phone too (item 92); Meranti Yard's is unchanged.
  const { GAPA_ANSWERED, GAPA_PITCH, GAPB_ADRS, REAL_EXPORT, REAL_EXPORT_READY, REAL_SPEC, REAL_TICKET_DETAILS, REAL_TICKETS } = useSample();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const sim = search.get('sim');
  const artifact = search.get('artifact') ?? '';
  const [open, setOpen] = useState<string | null>(artifact.startsWith('ticket-') ? artifact.slice(7).toUpperCase() : null);
  const [ready, setReady] = useState(false);
  const base = '/p/' + encodeURIComponent(projectId) + '/';
  const go = (path: string) => {
    rememberPhoneTab(projectId, stage, path);
    // A simulated state (?sim=) stays on while the tabs change, as ?sim=offline does on S35.
    navigate(base + path + (sim ? (path.includes('?') ? '&' : '?') + 'sim=' + sim : ''));
  };
  const switchStage = (id: StageId) => {
    const kept = id === 'planning' || id === 'spec' ? lastPhoneTab(projectId, id) : null;
    navigate(base + (kept ?? id));
  };

  const body = () => {
    if (sim === 'loading') return <PhoneLoading title={tab} />;
    if (sim === 'error')
      return <PhoneState error title={'Could not load ' + tab} text="The Spekin server did not answer. Nothing was changed." action={<Btn label="Try again" cls="ink" icon="history" does={'Loads the ' + tab.toLowerCase() + ' again'} feature="F652" onClick={() => navigate(base + PATH[tab])} />} />;
    if (sim === 'empty' && tab === 'Tickets')
      return <PhoneState title="No tickets yet" text="Tickets appear after you accept the breakdown proposal in Planning." action={<Btn label="Open the breakdown" cls="ink" does="Opens the breakdown proposal; accepting it writes the tickets" feature="F652" onClick={() => navigate(base + 'planning?artifact=tickets')} />} />;
    switch (tab) {
      case 'Spec':
        return <PhoneDoc title="Spec" pill={['ok', 'Accepted r3']} sections={REAL_SPEC} />;
      case 'Records':
        return <PhoneDoc title="Records" sections={GAPB_ADRS.map((a) => [a.id.replace('ADR-', ''), a.t, a.id + ' · ' + a.st[1] + ' in ' + a.rev])} />;
      case 'Interview':
        return <PhoneDoc title="Interview" sections={GAPA_ANSWERED.map(([q, text, a], i) => [String(i + 1), text, a + ' (' + q + ')'])} />;
      case 'Decisions':
        return <PhoneDoc title="Decisions" sections={GAPA_ANSWERED.map(([q, text, a, d], i) => [String(i + 1), d + ' · ' + a, 'From ' + q + ': ' + text])} />;
      case 'Pitch':
        return <PhoneDoc title="Pitch" sections={GAPA_PITCH.map(([field, text], i) => [String(i + 1), field, text])} />;
      case 'Tickets':
        return <PhoneTickets tickets={REAL_TICKETS} source="5 from breakdown r2" details={REAL_TICKET_DETAILS} open={open} onOpen={setOpen} onContract={() => navigate(base + 'frontend')} />;
      case 'Export':
        return (
          <PhoneExport
            items={REAL_EXPORT}
            ready={ready ? REAL_EXPORT_READY : null}
            onPrepare={() => setReady(true)}
            onDownload={() => setReady(false)}
            onShare={() => setReady(false)}
            onClose={() => setReady(false)}
          />
        );
      default:
        return null;
    }
  };
  return (
    <PhoneShell projectName={projectName} stage={stage} tab={tab} stages={stages} onSwitchStage={switchStage} onTab={go}>
      {body()}
    </PhoneShell>
  );
}

const PATH: Record<PhoneTab, string> = {
  Interview: 'planning?artifact=interview',
  Decisions: 'planning?artifact=decisions',
  Pitch: 'planning?artifact=pitch',
  Tickets: 'planning?artifact=tickets',
  Spec: 'spec',
  Records: 'spec/records',
  Export: 'spec/export',
  Frames: 'design',
};
