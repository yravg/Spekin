import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { SignOutButton } from '../auth/SignOutButton';
import type { UsageSnapshot } from '@spekin/contracts';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import type { SampleStage, StageId } from '../data/source';
import { NavMark } from '../shell/NavMark';
import { DeviceIcon } from './DeviceIcon';
import type { LayoutTier } from './layoutTier';
import { MobileTabs, StageSheet, type MobileTab } from './T01Parts';

// T01 for a real project (card OD-A9): below 1024 px the app bar, the stage sheet and the four
// workspace tabs around a body the live shell picks. Markup and classes are T01's; the data is the
// project's own. The tab and the screen are in the address, so a reload keeps them.

export type MobileTier = Exclude<LayoutTier, 'desktop'>;

/** What a body puts around itself: tabs sit under the app bar on a tablet, at the bottom on a phone. */
export interface MobileChrome {
  tier: MobileTier;
  appBar: ReactNode;
  tabs: ReactNode;
}

export function MobilePage({ chrome, children }: { chrome: MobileChrome; children: ReactNode }) {
  const phone = chrome.tier === 'phone';
  return (
    <>
      {chrome.appBar}
      {phone ? null : chrome.tabs}
      {children}
      {phone ? chrome.tabs : null}
    </>
  );
}

const never = () => () => {};

/** A screen with no phone drawing of its own: the desktop one stacked in one column, with its chat
 *  (where it has one) in a bottom sheet instead of beside it. */
export function MobileStacked({ chrome, chat, children }: { chrome: MobileChrome; chat?: LiveChat | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const sheet = !!chat && open;
  // The chat is out of sight, so its run and its problem are said here.
  const talk = useSyncExternalStore(chat?.subscribe ?? never, () => chat?.state() ?? null);
  const said = sheet || !talk ? null : talk.problem ? talk.problem.title + '. ' + talk.problem.detail : talk.run ? talk.run.agentName + ' is working. ' + talk.run.step : null;
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);
  return (
    <MobilePage chrome={chrome}>
      {said ? (
        <div className="ap-t01-notices">
          <div className="ap-mod-callout" role={talk?.problem ? 'alert' : 'status'}>
            <span>{said}</span>
          </div>
        </div>
      ) : null}
      {sheet ? <div className="mod-scrim" onClick={() => setOpen(false)} /> : null}
      <div className={sheet ? 'mod-sh ap-t01-desk ap-t01-chatsheet' : 'ap-t01-desk'} {...(sheet ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Chat', 'data-feature': 'F353' } : {})}>
        {sheet ? (
          <div className="mod-rh">
            <span className="fl" />
            <button type="button" className="mod-chb" data-does="Closes the chat sheet; a run goes on" data-feature="F353" onClick={() => setOpen(false)}>
              Close chat
            </button>
          </div>
        ) : null}
        {children}
      </div>
      {chat ? (
        <div className="mod-bar2">
          <button type="button" className="mod-b ghost grow" data-does="Opens the chat of this screen as a sheet" data-feature="F114" onClick={() => setOpen(true)}>
            <DeviceIcon name="up" size={18} />
            Open chat
          </button>
        </div>
      ) : null}
    </MobilePage>
  );
}

export function LiveMobileShell({
  tier,
  project,
  subtitle,
  stages,
  stage,
  usage,
  tab,
  waiting,
  onReadiness,
  children,
}: {
  tier: MobileTier;
  project: LiveProject;
  subtitle: string;
  stages: SampleStage[];
  stage: SampleStage;
  usage: UsageSnapshot | null;
  /** The workspace tab that is showing; null on a screen that is none of the four. */
  tab: MobileTab | null;
  /** How many pages wait for a decision. */
  waiting: number;
  onReadiness: () => void;
  children: (chrome: MobileChrome) => ReactNode;
}) {
  const navigate = useNavigate();
  const [stagesOpen, setStagesOpen] = useState(false);
  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const used = usage?.used ?? 0;
  const cap = usage?.cap ?? 0;
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  // Hosted credits apply only once a run reserved or spent some (audit F-20).
  const hosted = Boolean(usage && (usage.used || usage.reserved || usage.pending));
  const goTab = (next: MobileTab) => navigate(base + 'design' + (next === 'frames' ? '' : '?artifact=' + next));

  const stageChip = (
    <button
      type="button"
      className="mod-chb"
      data-does="Opens the stage list as a sheet: all eight stages with a text status; choosing one switches in place"
      data-feature="F356"
      onClick={() => setStagesOpen(true)}
    >
      <span>{stage.name}</span>
      <DeviceIcon name="chev" size={14} />
    </button>
  );
  const meter = (
    <button
      type="button"
      className="mod-mtr"
      aria-label={hosted ? 'Models and usage: ' + used.toLocaleString('en-US') + ' of ' + cap.toLocaleString('en-US') + ' credits used' : "Models and usage: no Spekin credits used, runs are billed by your agent's plan"}
      data-does="Opens Models and usage: the credits and agent tokens of this project and the agents on this computer"
      data-feature="F355"
      onClick={() => navigate(base + 'usage')}
    >
      {!hosted ? (
        'Usage'
      ) : (
        <>
          {tier === 'tablet' ? (
            <>
              Credits
              <i>
                <u style={{ width: pct + '%' }} />
              </i>
            </>
          ) : null}
          <b>{used.toLocaleString('en-US')}</b>
        </>
      )}
    </button>
  );
  const appBar =
    tier === 'tablet' ? (
      <header className="mod-ah">
        <NavMark feature="F544" touch />
        <div className="pj">
          {project.name}
          <span>{subtitle}</span>
        </div>
        <span className="fl" />
        {stageChip}
        {meter}
      </header>
    ) : (
      <header className="mod-pa">
        <NavMark feature="F544" touch />
        <b>{project.name}</b>
        <span className="fl" />
        {stageChip}
        {meter}
      </header>
    );
  const tabs = <MobileTabs tier={tier} current={tab} waiting={waiting} onSelect={goTab} />;

  return (
    <div className="ap-root" data-screen="T01" data-tier={tier}>
      <div className="sp-app mod-dsc ap-t01 ap-live-t01" data-feature="F352">
        {children({ tier, appBar, tabs })}
        {stagesOpen ? (
          <StageSheet stages={stages} current={stage.id} onSwitch={(next: StageId) => navigate(base + next)} onClose={() => setStagesOpen(false)}>
            <button
              type="button"
              className="mod-sa"
              data-does="Shows or hides what this stage has ready"
              data-feature="F101"
              onClick={() => {
                onReadiness();
                setStagesOpen(false);
              }}
            >
              <span>Stage readiness</span>
              <small data-feature="F112">Saved on this computer</small>
            </button>
            <SignOutButton variant="sheet" onSignedOut={() => setStagesOpen(false)} />
          </StageSheet>
        ) : null}
      </div>
    </div>
  );
}
