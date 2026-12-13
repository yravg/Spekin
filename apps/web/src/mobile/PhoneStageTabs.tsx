import { useState, type ReactNode } from 'react';
import type { StageId, StageTone } from '@spekin/sample';
import { NavMark } from '../shell/NavMark';
import { Btn } from '../ui/Button';
import { Icon, type IconName } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import type { PillTone } from '../data/source';
import { StageSheet } from './T01Parts';

// S61 Phone tabs (approved 13 Dec 2026, extends T01; audit F-11): below 768 px the link decides the tab, and the body
// shows that tab, not always Frames. The header names the stage, the bottom bar names the tab. Board:
// docs/design/spekin-canvas/boards-real.mjs (S61). Sample and live share these parts; the data differs.

export type PhoneStage = 'planning' | 'spec';
export type PhoneTab = 'Interview' | 'Decisions' | 'Pitch' | 'Tickets' | 'Spec' | 'Records' | 'Export' | 'Frames';

/** The tabs of each stage on a phone: label, icon and the route under /p/:project/ (the link keeps the tab). */
export const PHONE_TABS: Record<PhoneStage, [PhoneTab, IconName, string][]> = {
  planning: [
    ['Interview', 'comment', 'planning?artifact=interview'],
    ['Decisions', 'list', 'planning?artifact=decisions'],
    ['Pitch', 'doc', 'planning?artifact=pitch'],
    ['Tickets', 'grid', 'planning?artifact=tickets'],
  ],
  spec: [
    ['Spec', 'doc', 'spec'],
    ['Records', 'list', 'spec/records'],
    ['Export', 'download', 'spec/export'],
    ['Frames', 'frame', 'design'],
  ],
};
export const STAGE_NAME: Record<PhoneStage, string> = { planning: 'Planning', spec: 'Specification' };

/** Which phone tab a route asks for, or null when the route is not one of S61's (Design keeps T01). */
export function phoneTabFor(stage: StageId, pathname: string, artifact: string | null): PhoneTab | null {
  if (stage === 'spec') return pathname.endsWith('/spec/export') ? 'Export' : pathname.endsWith('/spec/records') ? 'Records' : 'Spec';
  if (stage !== 'planning') return null;
  if (!artifact || artifact === 'interview') return 'Interview';
  if (artifact === 'decisions') return 'Decisions';
  if (artifact === 'pitch') return 'Pitch';
  if (artifact === 'tickets' || artifact.startsWith('ticket-')) return 'Tickets';
  return null;
}

export interface PhoneStageRow {
  id: StageId;
  n: string;
  name: string;
  text: string;
}

/** The phone frame: header with the stage chip, the asked tab's body, the bottom tab bar (F648). */
export function PhoneShell(props: {
  projectName: string;
  stage: PhoneStage;
  tab: PhoneTab;
  stages: PhoneStageRow[];
  onSwitchStage: (id: StageId) => void;
  onTab: (path: string) => void;
  children: ReactNode;
}) {
  const { projectName, stage, tab, stages, onSwitchStage, onTab, children } = props;
  const [sheet, setSheet] = useState(false);
  const name = STAGE_NAME[stage];
  return (
    <div className="ap-root" data-screen="S61" data-tier="phone">
      <div className="sp-app mod-dsc ap-t01 ap-s61">
        <div className="mod-pa">
          <NavMark feature="F544" touch />
          <b>{projectName}</b>
          <span className="fl" />
          <button type="button" className="mod-chb" data-does="Opens the stage list as a bottom sheet; a stage opens on its last tab" data-feature="F356" onClick={() => setSheet(true)}>
            {name}
            <Icon name="chev" size={14} />
          </button>
        </div>
        <div className="rea-pb">{children}</div>
        <div className="isnew mod-tb" data-feature="F648" role="tablist" aria-label={name + ' tabs'}>
          {PHONE_TABS[stage].map(([label, icon, path]) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-current={label === tab ? 'page' : undefined}
              data-does={'Shows ' + label + ' in ' + name + '; the link keeps the tab (?artifact=)'}
              data-feature="F648"
              onClick={() => onTab(path)}
            >
              <Icon name={icon} size={22} />
              {label}
            </button>
          ))}
        </div>
        {sheet ? <StageSheet stages={stages} current={stage} onSwitch={onSwitchStage} onClose={() => setSheet(false)} /> : null}
      </div>
    </div>
  );
}

const Dot = ({ tone }: { tone: StageTone }) => <span className={'dot ' + tone} />;

/** A document tab (Spec, Decisions, Pitch, Interview, Records): numbered sections and an outline sheet (F649). */
export function PhoneDoc(props: { title: string; pill?: [PillTone, string]; sections: [string, string, string][]; feature?: string }) {
  const { title, pill, sections, feature = 'F649' } = props;
  const [outline, setOutline] = useState(false);
  const jump = (n: string) => {
    setOutline(false);
    document.getElementById('rea-sec-' + n)?.scrollIntoView({ block: 'start' });
  };
  return (
    <>
      <div className="isnew rea-pdoc" data-feature={feature}>
        <div className="rea-pt">
          <b>{title}</b>
          {pill ? <Pill tone={pill[0]} label={pill[1]} /> : null}
          <span className="fl" />
          <button type="button" className="rea-pib" aria-label="Outline" data-does="Opens the outline of the spec as a bottom sheet" data-feature="F649" onClick={() => setOutline(true)}>
            <Icon name="list" size={20} />
          </button>
        </div>
        {sections.map(([n, h, t]) => (
          <section key={n} className="rea-psec" id={'rea-sec-' + n}>
            <h4>
              <i>{n}</i>
              {h}
            </h4>
            <p>{t}</p>
          </section>
        ))}
      </div>
      {outline ? (
        <>
          <div className="rea-pscrim" onClick={() => setOutline(false)} />
          <div className="rea-psheet isnew" data-feature="F649" role="dialog" aria-label="Spec outline">
            <i className="grab" />
            <b>Outline</b>
            {sections.map(([n, h]) => (
              <button key={n} type="button" className="rea-pol" data-does={'Scrolls the spec to section ' + n} data-feature="F649" onClick={() => jump(n)}>
                <i>{n}</i>
                {h}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

export type PhoneTicket = [string, string, string, PillTone];
export type PhoneTicketDetail = { what: string; acceptance: [StageTone, string][]; contract: string };

/** The Tickets tab: the list, and one ticket full screen with its contract (F650). */
export function PhoneTickets(props: {
  tickets: PhoneTicket[];
  source: string;
  details: Record<string, PhoneTicketDetail>;
  open: string | null;
  onOpen: (id: string | null) => void;
  onContract: () => void;
}) {
  const { tickets, source, details, open, onOpen, onContract } = props;
  const t = open ? tickets.find((x) => x[0] === open) : undefined;
  const d = t ? details[t[0]] : undefined;
  if (t && d) {
    const contractId = d.contract.split(' · ')[0];
    return (
      <div className="isnew rea-pdoc" data-feature="F650">
        <div className="rea-pt">
          <button type="button" className="rea-pib" aria-label="Back to tickets" data-does="Back to the ticket list" data-feature="F650" onClick={() => onOpen(null)}>
            <Icon name="back" size={20} />
          </button>
          <b>{t[0]}</b>
          <Pill tone={t[3]} label={t[2]} />
        </div>
        <section className="rea-psec">
          <h4>{t[1]}</h4>
          <p>{d.what}</p>
        </section>
        <section className="rea-psec">
          <h4>Acceptance</h4>
          <p>
            {d.acceptance.map(([k, line], i) => (
              <span key={i}>
                {i ? <br /> : null}
                <Dot tone={k} /> {line}
              </span>
            ))}
          </p>
        </section>
        <section className="rea-psec">
          <h4>Contract</h4>
          <p>
            {d.contract} ·{' '}
            <button type="button" className="rea-link" data-does={'Opens 04 Frontend at contract ' + contractId} data-feature="F650" onClick={onContract}>
              Open in Frontend
            </button>
          </p>
        </section>
      </div>
    );
  }
  return (
    <div className="isnew rea-pdoc" data-feature="F650">
      <div className="rea-pt">
        <b>Tickets</b>
        <span className="rea-pmute">{source}</span>
      </div>
      {tickets.map(([id, title, st, tone]) => (
        <button key={id} type="button" className="rea-prow" data-does={'Opens ticket ' + id + ': its criteria, contract and status'} data-feature="F650" onClick={() => onOpen(id)}>
          <span className="tx">
            <b>{id}</b>
            {title}
          </span>
          <Pill tone={tone} label={st} />
        </button>
      ))}
    </div>
  );
}

export type PhoneExportItem = [string, string, boolean];

/** The Export tab: accepted revisions only, then a ready sheet with the zip (F651). */
export function PhoneExport(props: {
  items: PhoneExportItem[];
  ready: { file: string; files: number; size: string } | null;
  busy?: boolean;
  onPrepare: () => void;
  onDownload: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const { items, ready, busy, onPrepare, onDownload, onShare, onClose } = props;
  const count = items.filter((i) => i[2]).length;
  return (
    <>
      <div className="isnew rea-pdoc" data-feature="F651">
        <div className="rea-pt">
          <b>Export</b>
          <span className="rea-pmute">accepted revisions only</span>
        </div>
        {items.map(([n, s, ok]) => (
          <label key={n} className={'rea-pck' + (ok ? '' : ' off')} title={ok ? undefined : 'Only accepted revisions can leave Spekin'}>
            <span className="bx">{ok ? <Icon name="check" size={14} stroke={2.5} /> : null}</span>
            <span className="tx">
              <b>{n}</b>
              {s}
            </span>
          </label>
        ))}
        <div className="rea-pbar">
          {count ? (
            <Btn label={(busy ? 'Preparing' : 'Prepare export') + ' · ' + count + ' files'} cls="ink" does={'Builds the zip from the ' + count + ' accepted revisions; drafts never leave Spekin'} feature="F651" onClick={onPrepare} />
          ) : (
            <Btn label="Prepare export · 0 files" cls="ink" later="Builds the zip once a revision is accepted" feature="F651" />
          )}
        </div>
      </div>
      {ready ? (
        <>
          <div className="rea-pscrim" onClick={onClose} />
          <div className="rea-psheet isnew" data-feature="F651" role="dialog" aria-label="Export ready">
            <i className="grab" />
            <b>Export ready</b>
            <p>
              {ready.file} · {ready.files} files · {ready.size}
            </p>
            <Btn label="Download zip" cls="ink" icon="download" does="Downloads the zip to this phone" feature="F651" onClick={onDownload} />
            <Btn label="Share…" icon="share" does="Opens the phone’s share sheet with the zip" feature="F651" onClick={onShare} />
          </div>
        </>
      ) : null}
    </>
  );
}

/** Empty or error for the asked tab (F652): what is true and one next step. */
export function PhoneState(props: { title: string; text: string; error?: boolean; action: ReactNode }) {
  const { title, text, error, action } = props;
  return (
    <div className="isnew rea-pdoc" data-feature="F652">
      <div className="rea-pstate" role={error ? 'alert' : undefined}>
        <h4>{title}</h4>
        <p>{text}</p>
        {action}
      </div>
    </div>
  );
}

const Skel = () => (
  <div className="rea-skl" aria-hidden="true">
    {[78, 64, 70, 52].map((w) => (
      <i key={w} style={{ width: w + '%' }} />
    ))}
  </div>
);

/** Loading in the tab's own shape (F652). */
export function PhoneLoading({ title }: { title: string }) {
  return (
    <div className="isnew rea-pdoc" data-feature="F652" aria-busy="true">
      <div className="rea-pt">
        <b>{title}</b>
      </div>
      <Skel />
      <Skel />
    </div>
  );
}
