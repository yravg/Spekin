import type { ReactNode } from 'react';
import { SignOutButton } from '../auth/SignOutButton';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { DOMAINS, type CreateDomain } from '../projects/ProjectsHome';
import type { LiveProject } from '../data/live';
import { DeviceIcon } from './DeviceIcon';
import type { MobileTier } from './LiveMobileShell';
import { Sheet } from './T01Parts';

// S27 Projects home of a real project list on a tablet or phone (card OD-A9), in T01's markup and
// classes: the composer, the projects as rows, row actions and New project in bottom sheets. The
// data and every write are LiveProjectsHome's own.

export interface MobileHomeProps {
  tier: MobileTier;
  /** What the home screen has read. */
  status: 'ready' | 'failed' | 'loading';
  live: LiveProject[];
  deleted: LiveProject[];
  showDeleted: boolean;
  alerts: ReactNode;
  /** A write that failed while the New project sheet is open. */
  dialogAlert: ReactNode;
  idea: string;
  ideaCount: string;
  canCreate: boolean;
  /** Null until the person picks one: no domain is chosen for them (audit F-06). */
  domain: CreateDomain | null;
  dialog: boolean;
  menu: string | null;
  ideaBox: (rows: number, run?: boolean) => ReactNode;
  domainName: (p: LiveProject) => string;
  onDomain: (domain: CreateDomain) => void;
  onDialog: (open: boolean) => void;
  onMenu: (id: string | null) => void;
  onShowDeleted: (show: boolean) => void;
  onCreate: (run: boolean) => void;
  onOpen: (id: string) => void;
  onDelete: (project: LiveProject) => void;
  onRestore: (project: LiveProject) => void;
  /** Present only when the data layer can duplicate; the sheet then offers it between Open and Delete. */
  onDuplicate?: (project: LiveProject) => void;
}

export function LiveMobileHome(p: MobileHomeProps) {
  const shown = p.showDeleted ? p.deleted : p.live;
  const picked = p.live.find((x) => x.id === p.menu) ?? null;
  const newProject = (
    <button type="button" className="mod-chb" data-does="Opens the Create project dialog" data-feature="F130" onClick={() => p.onDialog(true)}>
      <Icon name="plus" size={16} />
      New project
    </button>
  );
  const domains = (
    <div className="ap-t01-row" role="radiogroup" aria-label="What is it for" data-feature="F123">
      {DOMAINS.map((d) => (
        <button key={d.id} type="button" role="radio" aria-checked={p.domain === d.id} className="mod-chb" data-does={'Sets the domain of the new project to ' + d.name} data-feature="F123" onClick={() => p.onDomain(d.id)}>
          <Icon name={d.icon} size={16} />
          {d.name}
        </button>
      ))}
    </div>
  );
  return (
    <div className="ap-root" data-screen="S27" data-tier={p.tier} data-live-home={p.status}>
      <div className="sp-app mod-dsc ap-t01 ap-live-t01" data-feature="F352">
        <header className={p.tier === 'tablet' ? 'mod-ah' : 'mod-pa'}>
          <span className="sp-mark" aria-hidden="true">
            S
          </span>
          <b className="ap-t01-title">Projects</b>
          <span className="fl" />
          <SignOutButton variant="mobile" />
          {newProject}
        </header>
        <div className="mod-pb ap-t01-scroll">
          {p.alerts}
          {p.status === 'loading' ? (
            <p className="sub" role="status">
              Reading your projects…
            </p>
          ) : null}
          {p.showDeleted || p.dialog ? null : (
            <div className="mod-bun" data-feature="F122">
              <span className="k">Describe what you want to build</span>
              <div className="ap-t01-idea">{p.ideaBox(3, true)}</div>
              <span>{p.ideaCount}</span>
              {domains}
              <button type="button" className="mod-b ink" disabled={!p.canCreate} data-does="Opens New project with this idea filled in: choose what it is for, then create it; enabled from 20 characters" data-feature="F122" onClick={() => p.onCreate(true)}>
                <Icon name="up" size={16} />
                Start
              </button>
            </div>
          )}
          <div className="mod-tg" role="group" aria-label="Which projects">
            <button type="button" aria-pressed={!p.showDeleted} data-does="Shows your projects, newest first" data-feature="F125" onClick={() => p.onShowDeleted(false)}>
              Projects {p.live.length}
            </button>
            <button type="button" aria-pressed={p.showDeleted} data-does="Shows projects deleted in the last 30 days, each with Restore" data-feature="F134" onClick={() => p.onShowDeleted(true)}>
              Recently deleted {p.deleted.length}
            </button>
          </div>
          <div className="mod-pl" data-feature="F125">
            {shown.map((project) => {
              const ready = project.stages.filter((s) => s.st === 'ok').length;
              return (
                <div key={project.id} className="mod-pr" data-project={project.id}>
                  <button type="button" className="go" data-does={'Opens ' + project.name} data-feature="F126" onClick={() => p.onOpen(project.id)}>
                    <span className="tx">
                      {project.name}
                      <small>
                        {p.domainName(project)}
                        {p.showDeleted ? (
                          <Pill tone="warn" label={project.daysLeft > 0 ? project.daysLeft + (project.daysLeft === 1 ? ' day left' : ' days left') : 'Window closed'} />
                        ) : (
                          <Pill tone="mute" label={ready + ' of 8 ready'} />
                        )}
                      </small>
                    </span>
                  </button>
                  {p.showDeleted ? (
                    project.daysLeft > 0 ? (
                      <button type="button" className="mod-chb" data-does={'Restores ' + project.name + ' with its stages and history'} data-feature="F134" onClick={() => p.onRestore(project)}>
                        Restore
                      </button>
                    ) : null
                  ) : (
                    <button type="button" className="mo" aria-label={'Actions for ' + project.name} data-does="Opens a bottom sheet: Open, Duplicate or Delete" data-feature="F135" onClick={() => p.onMenu(project.id)}>
                      <DeviceIcon name="more" size={22} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {p.status === 'ready' && !shown.length ? <p className="sub">{p.showDeleted ? 'Nothing was deleted.' : 'No projects yet. The ones you make show up here.'}</p> : null}
        </div>
        {picked ? (
          <Sheet label={'Actions for ' + picked.name} feature="F135" onClose={() => p.onMenu(null)}>
            <h4>{picked.name}</h4>
            <button type="button" className="mod-sa" data-does={'Opens ' + picked.name} data-feature="F135" onClick={() => p.onOpen(picked.id)}>
              <DeviceIcon name="arrowR" size={22} />
              Open
            </button>
            {p.onDuplicate ? (
              <button type="button" className="mod-sa" data-does={'Creates a copy of ' + picked.name} data-feature="F135" onClick={() => p.onDuplicate?.(picked)}>
                <DeviceIcon name="copy" size={22} />
                Duplicate
              </button>
            ) : null}
            <button type="button" className="mod-sa" data-does={'Moves ' + picked.name + ' to Recently deleted; it can be restored for 30 days'} data-feature="F135" onClick={() => p.onDelete(picked)}>
              <DeviceIcon name="x" size={22} />
              Delete
            </button>
            <div className="btns">
              <button type="button" className="mod-b ghost grow" data-does="Closes the sheet; nothing changes" data-feature="F353" onClick={() => p.onMenu(null)}>
                Cancel
              </button>
            </div>
          </Sheet>
        ) : null}
        {p.dialog ? (
          <Sheet label="New project" feature="F130" onClose={() => p.onDialog(false)}>
            <h4>New project</h4>
            <span className="sm">Creating it costs no credits. The name comes from your idea.</span>
            {domains}
            <div className="ap-t01-idea">{p.ideaBox(4)}</div>
            <span className="sm">{p.ideaCount} · 20 characters or more</span>
            {p.dialogAlert}
            <div className="btns">
              <button type="button" className="mod-b ghost grow" data-does="Closes the dialog without creating anything" data-feature="F130" onClick={() => p.onDialog(false)}>
                Cancel
              </button>
              <button type="button" className="mod-b ink grow" disabled={!p.canCreate || p.domain === null} data-does="Creates the project and opens its Planning stage; disabled until a domain is chosen and the idea has 20 characters" data-feature="F130" onClick={() => p.onCreate(false)}>
                Create project
              </button>
            </div>
          </Sheet>
        ) : null}
      </div>
    </div>
  );
}