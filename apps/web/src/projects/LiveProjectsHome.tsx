import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { nameProblem, NAME_MAX, liveProjects, type LiveList, type LiveProject, type LiveProjects } from '../data/live';
import { useLayoutTier } from '../mobile/layoutTier';
import { LiveMobileHome } from '../mobile/LiveMobileHome';
import { Icon } from '../ui/Icon';
import { IntakeIcon } from './IntakeIcon';
import { sampleData, SAMPLE_PROJECT_ID } from '../data/source';
import { liveLinks, type LinkedFolder, type LinkedFolders } from '../data/links';
import { LinkedStrip, LinkFolderDialog } from './LinkFolder';
import type { StageTone } from '@spekin/contracts';
import { DOMAINS, IntakeBtn, IntakeIconBtn, ProjectCard, ProjectThumb, TXT, type CreateDomain } from './ProjectsHome';

// S27 Projects home in live mode (card OD-A2): the boards' markup and classes, with the engine's
// projects and Spekin's stages. Controls the boards draw that have no live behaviour yet (switch
// palette, filters, usage, settings, references) are left out. The demo projects stay beside your own
// (owner rule, 12 Dec 2026): the sample's S27 cards, without a card menu; each opens Meranti Yard's
// sample screens, read from the Rust server's seeded sample, the same as in sample mode.

export type LiveHomeView = 'home' | 'all' | 'first' | 'restore';

const STAGE_NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
// The server is the rule (spekin-core live.rs); these only hold the button until it would accept.
const IDEA_MIN = 20;
const IDEA_MAX = 4000;
const ideaLength = (idea: string) => [...idea.trim()].length;
const ideaFits = (idea: string) => ideaLength(idea) >= IDEA_MIN && ideaLength(idea) <= IDEA_MAX;
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const domainName = (p: LiveProject) => DOMAINS.find((d) => d.id === p.domain)?.name ?? 'No domain chosen';

function Alert({ title, detail, onRetry }: { title: string; detail: string; onRetry?: () => void }) {
  return (
    <div className="sp-banner bad" role="alert" data-feature="F134">
      <span className="ib">
        <Icon name="alert" size={16} />
      </span>
      <p>
        <b>{title}.</b> {detail}
      </p>
      {onRetry ? <IntakeBtn label="Try again" sm cls="ink" does="Reads the projects again" feature="F124" onClick={onRetry} /> : null}
    </div>
  );
}

function LiveCard(props: {
  project: LiveProject;
  gone?: boolean;
  menuOpen: boolean;
  onOpen: () => void;
  onMenu: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onRename: () => void;
}) {
  const { project: p, gone, menuOpen, onOpen, onMenu, onDelete, onRestore, onRename } = props;
  const marks = STAGE_NAMES.map((name, i) => ({ name: p.stages[i]?.name ?? name, tone: p.stages[i]?.st ?? ('ring' as const) }));
  const ready = marks.filter((m) => m.tone === 'ok').length;
  return (
    <article className={'int-card' + (gone ? ' gone' : '')} data-project={p.id}>
      <div className="int-thw">
        <button type="button" className="int-th" aria-label={'Open ' + p.name} data-does={'Opens ' + p.name} data-feature="F126" onClick={onOpen}>
          <ProjectThumb thumb="empty" />
        </button>
        {gone ? (
          <div className="int-gone">
            <IntakeIcon name="trash" size={14} />
            {p.daysLeft > 0 ? p.daysLeft + (p.daysLeft === 1 ? ' day left' : ' days left') : 'The restore window has closed'}
            {p.daysLeft > 0 ? (
              <IntakeBtn label="Restore" cls="ink" sm does={'Restores ' + p.name + ' with its stages and history'} feature="F134" onClick={onRestore} />
            ) : null}
          </div>
        ) : (
          <IntakeIconBtn icon="more" label={'Actions for ' + p.name} does="Opens the card menu: Open, Rename or Delete" feature="F135" onClick={onMenu} />
        )}
        {menuOpen ? (
          <div className="ap-menu ap-live-menu" role="menu" aria-label={'Actions for ' + p.name} data-feature="F135">
            <button type="button" role="menuitem" className="ap-menu-it" data-does={'Opens ' + p.name} data-feature="F135" onClick={onOpen}>
              Open
            </button>
            <button type="button" role="menuitem" className="ap-menu-it" data-does={'Opens Rename: give ' + p.name + ' a new name'} data-feature="F135" onClick={onRename}>
              Rename
            </button>
            <button
              type="button"
              role="menuitem"
              className="ap-menu-it"
              data-does={'Moves ' + p.name + ' to Recently deleted; it can be restored for 30 days'}
              data-feature="F135"
              onClick={onDelete}
            >
              Delete
            </button>
          </div>
        ) : null}
      </div>
      <div className="int-cb">
        <button type="button" className="int-cn" data-does={'Opens ' + p.name} data-feature="F126" onClick={onOpen}>
          {p.name}
        </button>
        <span className="int-cp" title={p.idea || undefined}>
          {p.idea || 'No idea recorded'}
        </span>
        <span className="int-cp">{domainName(p)}</span>
        <div className="int-cm">
          <span className="int-mk" role="img" aria-label={'Stages: ' + marks.map((m) => m.name + ' ' + TXT[m.tone]).join(', ')}>
            {marks.map((m) => (
              <i key={m.name} className={'dot ' + m.tone} title={m.name + ': ' + TXT[m.tone]} />
            ))}
          </span>
          <em>{ready} of 8 ready</em>
        </div>
        <div className="int-cf">
          <span>Created {day(p.createdAt)}</span>
        </div>
      </div>
    </article>
  );
}

export function LiveProjectsHome({
  initialView = 'home',
  projects = liveProjects,
  links = liveLinks,
}: {
  initialView?: LiveHomeView;
  projects?: LiveProjects;
  links?: LinkedFolders;
}) {
  const navigate = useNavigate();
  // S59 sends people back here with what to show: a dialog, Recently deleted, or a linked folder's card.
  const asked = (useLocation().state ?? {}) as { dialog?: 'new' | 'link'; view?: 'restore'; showLink?: string };
  const [view, setView] = useState<LiveHomeView>(asked.view ?? (asked.showLink ? 'all' : initialView));
  const [list, setList] = useState<LiveList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
  const [dialog, setDialog] = useState(asked.dialog === 'new');
  // No domain is chosen for the person (audit F-06): the dialog waits until they pick one.
  const [domain, setDomain] = useState<CreateDomain | null>(null);
  const [idea, setIdea] = useState('');
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  // Rename (audit F-15): the project being renamed and the name typed so far.
  const [renaming, setRenaming] = useState<LiveProject | null>(null);
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  // Link an existing folder (wireframe link-existing-folder.html, owner approved 12 Dec 2026).
  const [linkDialog, setLinkDialog] = useState(asked.dialog === 'link');
  const [linked, setLinked] = useState<LinkedFolder[] | null>(null);
  const [showLink, setShowLink] = useState<string | null>(asked.showLink ?? null);
  const openLink = (id: string) => navigate('/l/' + encodeURIComponent(id));
  const tier = useLayoutTier();
  const readLinks = useCallback(async () => {
    try {
      setLinked(await links.list());
    } catch {
      setLinked([]);
    }
  }, [links]);
  useEffect(() => {
    void readLinks();
  }, [readLinks]);
  useEffect(() => {
    if (!showLink || !linked) return;
    const card = [...document.querySelectorAll<HTMLElement>('[data-link]')].find((el) => el.dataset.link === showLink);
    if (!card) return;
    card.scrollIntoView?.({ block: 'center' });
    card.focus();
    setShowLink(null);
  }, [showLink, linked, view]);

  // Only the newest read may draw: an older, slower answer is dropped.
  const reading = useRef(0);
  const read = useCallback(async () => {
    const mine = ++reading.current;
    try {
      const next = await projects.list();
      if (mine !== reading.current) return;
      setList(next);
      setLoadError(null);
    } catch (error) {
      if (mine === reading.current) setLoadError(said(error));
    }
  }, [projects]);
  useEffect(() => {
    void read();
    return () => {
      reading.current += 1;
    };
  }, [read]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setDialog(false);
      setLinkDialog(false);
      setMenu(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const open = (id: string) => navigate('/p/' + encodeURIComponent(id) + '/planning');

  /** One door to a new project (audit F-06): the Home box opens the New project dialog with the
   *  idea filled in; only the dialog creates, and it opens Planning ("Creating it costs no credits"). */
  function start() {
    if (creating || !ideaFits(idea)) return;
    setActionError(null);
    setDialog(true);
  }
  async function create() {
    if (creating || !ideaFits(idea) || domain === null) return;
    setCreating(true);
    setActionError(null);
    try {
      const id = await projects.create(domain, idea.trim());
      return open(id);
    } catch (error) {
      setActionError({ title: 'The project was not created', detail: said(error) });
      setCreating(false);
      void read();
    }
  }

  async function write(what: string, run: () => Promise<void>) {
    setMenu(null);
    setActionError(null);
    try {
      await run();
    } catch (error) {
      setActionError({ title: what, detail: said(error) });
    }
    await read();
  }

  const live = list?.live ?? [];
  // Recent, newest first (owner, 12 Dec 2026): your projects by when they were made, linked folders by
  // when they were linked or last refreshed, mixed together, five at most.
  const recent = [
    ...live.map((p) => ({ id: p.id, name: p.name, at: p.createdAt, link: false, tone: 'ring' as StageTone })),
    ...(linked ?? []).map((f) => ({ id: f.id, name: f.name, at: f.updatedAt, link: true, tone: f.stages.find((t) => t !== 'ok') ?? ('ok' as StageTone) })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 5);
  const deleted = list?.deleted ?? [];
  // Your projects and the folders linked in place both count (audit F-26).
  const linkedCount = linked?.length ?? 0;
  const total = live.length + linkedCount;
  const isFirst = list !== null && (view === 'first' || view === 'home') && live.length === 0;
  const showDeleted = view === 'restore';
  const shown = showDeleted ? deleted : live;

  const ideaKeys = (run: boolean) => (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (run) start();
      else void create();
    }
  };
  const ideaBox = (rows: number, run = false) => (
    <textarea
      className="ap-live-idea"
      aria-label="What do you want to build?"
      placeholder="Describe the app you want, in 20 characters or more"
      rows={rows}
      maxLength={IDEA_MAX}
      value={idea}
      onChange={(e) => setIdea(e.target.value)}
      onKeyDown={ideaKeys(run)}
    />
  );
  const demoStrip = (
    <div className="int-strip" data-demos="" data-feature="F124">
      <div className="int-sh">
        <b>Demo projects</b>
      </div>
      <div className="int-grid">
        {sampleData.INTAKE_PROJECTS.map((p) => (
          <ProjectCard key={p.id} project={p} onOpen={() => navigate('/p/' + SAMPLE_PROJECT_ID + '/design')} onRestore={() => undefined} />
        ))}
      </div>
    </div>
  );
  const card = (p: LiveProject) => (
    <LiveCard
      key={p.id}
      project={p}
      gone={showDeleted}
      menuOpen={menu === p.id}
      onOpen={() => open(p.id)}
      onMenu={() => setMenu(menu === p.id ? null : p.id)}
      onDelete={() => void write('The project was not deleted', () => projects.remove(p))}
      onRestore={() => void write('The project was not restored', () => projects.restore(p.id))}
      onRename={() => {
        setMenu(null);
        setRenameError(null);
        setNewName(p.name);
        setRenaming(p);
      }}
    />
  );
  async function saveName() {
    if (!renaming) return;
    const problem = nameProblem(newName);
    if (problem) return setRenameError(problem);
    try {
      await projects.rename(renaming.id, newName);
      setRenaming(null);
      await read();
    } catch (error) {
      setRenameError(said(error));
    }
  }
  const domainChips = (
    <div className="int-chips" data-feature="F123">
      <span className="lb">Start from</span>
      {DOMAINS.map((d) => (
        <button
          key={d.id}
          type="button"
          className="int-chip"
          aria-pressed={domain === d.id}
          data-does={'Sets the domain of the new project to ' + d.name}
          data-feature="F123"
          onClick={() => setDomain(d.id)}
        >
          <Icon name={d.icon} size={14} />
          {d.name}
        </button>
      ))}
    </div>
  );

  if (tier !== 'desktop') {
    const failedWrite = actionError ? <Alert title={actionError.title} detail={actionError.detail} /> : null;
    const alerts = (
      <>
        {loadError ? <Alert title="Your projects could not be read" detail={loadError + ' Check that npm run app is still running.'} onRetry={() => void read()} /> : null}
        {dialog ? null : failedWrite}
      </>
    );
    return (
      <LiveMobileHome
        tier={tier}
        status={list ? 'ready' : loadError ? 'failed' : 'loading'}
        live={live}
        deleted={deleted}
        showDeleted={showDeleted}
        alerts={alerts}
        dialogAlert={failedWrite}
        idea={idea}
        ideaCount={ideaLength(idea) + ' / 4,000'}
        canCreate={!creating && ideaFits(idea)}
        domain={domain}
        dialog={dialog}
        menu={menu}
        ideaBox={ideaBox}
        domainName={domainName}
        onDomain={setDomain}
        onDialog={setDialog}
        onMenu={setMenu}
        onShowDeleted={(show) => setView(show ? 'restore' : 'home')}
        onCreate={(run) => (run ? start() : void create())}
        onOpen={open}
        onDelete={(p) => void write('The project was not deleted', () => projects.remove(p))}
        onRestore={(p) => void write('The project was not restored', () => projects.restore(p.id))}
      />
    );
  }

  return (
    <div className="ap-root" data-screen="S27" data-live-home={list ? 'ready' : loadError ? 'failed' : 'loading'}>
      <div className="int-app">
        <header className="sp-top">
          <span className="sp-mark" aria-hidden="true">
            S
          </span>
          <span className="int-crumb">{isFirst ? 'Welcome' : 'Projects'}</span>
          <span className="sp-fill" />
        </header>

        <div className="int-body">
          <nav className="int-rail" aria-label="Spekin" data-feature="F121">
            <div className="int-rtop">
              <IntakeBtn label="New project" cls="ink" icon="plus" does="Opens the Create project dialog" feature="F130" onClick={() => setDialog(true)} />
            </div>
            <div className="int-rtop">
              <IntakeBtn label="Link a folder" cls="ghost" does="Opens the Link a folder dialog: link a folder that already exists on this computer, in place" feature="LINK" onClick={() => setLinkDialog(true)} />
            </div>
            <button
              type="button"
              className="int-nav"
              aria-current={view === 'home' || view === 'first' ? 'page' : undefined}
              data-does="Opens Home: the composer and your recent projects"
              data-feature="F121"
              onClick={() => setView('home')}
            >
              <IntakeIcon name="home" size={16} />
              Home
            </button>
            <button
              type="button"
              className="int-nav"
              aria-current={view === 'all' || showDeleted ? 'page' : undefined}
              data-does="Opens All projects"
              data-feature="F121"
              onClick={() => setView('all')}
            >
              <IntakeIcon name="folder" size={16} />
              Projects
              {list ? <span className="n">{total}</span> : null}
            </button>
            <div className="int-rl">
              Recent<span>newest first</span>
            </div>
            {list && recent.length === 0 ? <p className="int-rempty">No projects yet. The ones you make show up here.</p> : null}
            {recent.map((r) =>
              r.link ? (
                <button
                  key={'link:' + r.id}
                  type="button"
                  className="int-rp"
                  data-link-recent={r.id}
                  data-does={'Opens ' + r.name}
                  data-feature="F626"
                  onClick={() => openLink(r.id)}
                >
                  <i className={'dot ' + r.tone} />
                  <span>{r.name}</span>
                </button>
              ) : (
                <button key={r.id} type="button" className="int-rp" data-does={'Opens ' + r.name} data-feature="F121" onClick={() => open(r.id)}>
                  <i className="dot ring" />
                  <span>{r.name}</span>
                </button>
              ),
            )}
            <div className="int-rfoot">
              <button
                type="button"
                className="int-nav"
                aria-pressed={showDeleted}
                data-does="Opens projects deleted in the last 30 days, each with Restore"
                data-feature="F134"
                onClick={() => setView('restore')}
              >
                <IntakeIcon name="trash" size={16} />
                Recently deleted
                {deleted.length ? <span className="bd">{deleted.length}</span> : null}
              </button>
              <div className="int-user">
                <IntakeIcon name="lock" size={16} />
                <span>
                  <b>This computer</b>Your projects are kept here
                </span>
              </div>
            </div>
          </nav>

          <section className="int-main" aria-label={isFirst ? 'Start' : showDeleted ? 'Recently deleted' : view === 'all' ? 'All projects' : 'Home'}>
            {loadError ? <Alert title="Your projects could not be read" detail={loadError + ' Check that npm run app is still running.'} onRetry={() => void read()} /> : null}
            {actionError && !dialog ? <Alert title={actionError.title} detail={actionError.detail} /> : null}
            {!list ? (
              loadError ? null : (
                <p className="ap-live-hint" role="status">
                  Reading your projects…
                </p>
              )
            ) : isFirst ? (
              <div className="int-first" data-feature="F132">
                <h1 className="int-h1">Start your first project</h1>
                <p className="int-sub">Pick what it is for, then describe what you want to build.</p>
                <div className="int-st3 d4">
                  {DOMAINS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={d.id === 'control' ? 'int-sc lead' : 'int-sc'}
                      data-does={'Opens the Create project dialog with ' + d.name + ' already chosen'}
                      data-feature="F132"
                      onClick={() => {
                        setDomain(d.id);
                        setDialog(true);
                      }}
                    >
                      <span className="tile">
                        <Icon name={d.icon} size={18} />
                      </span>
                      <b>{d.name}</b>
                      {d.sub}
                      <span className="go">
                        {d.go}
                        <IntakeIcon name="arrow" size={14} />
                      </span>
                    </button>
                  ))}
                </div>
                <p className="int-priv">
                  <IntakeIcon name="lock" size={13} />
                  Everything you add stays on this computer.
                </p>
                {demoStrip}
              </div>
            ) : view === 'home' || view === 'first' ? (
              <div className="ap-live-scroll">
                <div className="int-hero">
                  <h1 className="int-h1">Describe what you want to build</h1>
                  <p className="int-sub">Spekin turns the idea into a spec, a design and a coding hand-off. Nothing is approved until you review it.</p>
                  <div className="int-comp" data-feature="F122">
                    <div className="ta">{ideaBox(3, true)}</div>
                    <div className="int-cr">
                      <span className="int-cnt">{ideaLength(idea)} / 4,000</span>
                      <button
                        type="button"
                        className="sp-send"
                        aria-label="Start"
                        disabled={creating || !ideaFits(idea)}
                        data-does="Opens New project with this idea filled in: choose what it is for, then create it; enabled from 20 characters"
                        data-feature="F122"
                        onClick={start}
                      >
                        <Icon name="up" size={15} stroke={2} />
                      </button>
                    </div>
                  </div>
                  {domainChips}
                </div>
                <div className="int-strip" data-feature="F124">
                  <div className="int-sh">
                    <b>Recent projects</b>
                    <IntakeBtn label={'View all ' + total} sm cls="plain" does="Opens All projects" feature="F125" onClick={() => setView('all')} />
                  </div>
                  <div className="int-grid">{live.slice(0, 4).map(card)}</div>
                </div>
                {demoStrip}
              </div>
            ) : (
              <div className="ap-live-scroll">
                <div className="int-ph">
                  <div>
                    <h1>{showDeleted ? 'Recently deleted' : 'All projects'}</h1>
                    <p>
                      {showDeleted
                        ? 'Kept for 30 days, each with Restore'
                        : live.length +
                          (live.length === 1 ? ' project' : ' projects') +
                          (linkedCount ? ' and ' + linkedCount + (linkedCount === 1 ? ' linked folder' : ' linked folders') : '') +
                          ', newest first'}
                    </p>
                  </div>
                  <span className="sp-fill" />
                  <IntakeBtn label="Link a folder" cls="ghost" does="Opens the Link a folder dialog: link a folder that already exists on this computer, in place" feature="LINK" onClick={() => setLinkDialog(true)} />
                  <IntakeBtn label="New project" cls="ink" icon="plus" does="Opens the Create project dialog" feature="F130" onClick={() => setDialog(true)} />
                </div>
                <div className="int-grid" data-feature="F125">
                  {shown.map(card)}
                  {showDeleted ? null : (
                    <button type="button" className="int-new" data-does="Opens the Create project dialog" data-feature="F130" onClick={() => setDialog(true)}>
                      <IntakeIcon name="plus" size={20} />
                      <b>New project</b>
                      Pick a domain, then describe the idea
                    </button>
                  )}
                </div>
                {showDeleted && !shown.length ? <p className="ap-live-hint">Nothing was deleted.</p> : null}
                {showDeleted ? null : <LinkedStrip folders={linked} onOpen={openLink} />}
                {showDeleted ? null : demoStrip}
              </div>
            )}
          </section>
        </div>

        {linkDialog ? (
          <LinkFolderDialog
            links={links}
            onClose={() => setLinkDialog(false)}
            onLinked={() => void readLinks()}
            onOpen={(id) => {
              setLinkDialog(false);
              openLink(id);
            }}
          />
        ) : null}
        {renaming ? <div className="int-scrim" onClick={() => setRenaming(null)} /> : null}
        {renaming ? (
          <div className="int-mod" role="dialog" aria-label="Rename project" data-feature="F135">
            <div className="int-mh">
              <b>Rename project</b>
              <span>{renaming.name}</span>
              <span className="sp-fill" />
              <IntakeIconBtn icon="x" label="Close" does="Closes Rename without changing the name" feature="F135" onClick={() => setRenaming(null)} />
            </div>
            <div className="int-mb">
              <div className="int-fl">
                <div className="lb">
                  Name<span>1 to {NAME_MAX} characters</span>
                </div>
                <div className="int-fi">
                  <input
                    className="ap-live-name"
                    aria-label="Project name"
                    value={newName}
                    maxLength={NAME_MAX}
                    autoFocus
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveName();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                </div>
              </div>
              {renameError ? <Alert title="The name was not changed" detail={renameError} /> : null}
            </div>
            <div className="int-mf">
              <span className="sp-fill" />
              <IntakeBtn label="Cancel" cls="plain" does="Closes Rename without changing the name" feature="F135" onClick={() => setRenaming(null)} />
              <IntakeBtn label="Save name" cls="ink" does="Saves the new name; the project's stages and history stay as they are" feature="F135" onClick={() => void saveName()} />
            </div>
          </div>
        ) : null}
        {dialog ? <div className="int-scrim" onClick={() => setDialog(false)} /> : null}
        {dialog ? (
          <div className="int-mod" role="dialog" aria-label="New project" data-feature="F130">
            <div className="int-mh">
              <b>New project</b>
              <span>Creating it costs no credits</span>
              <span className="sp-fill" />
              <IntakeIconBtn icon="x" label="Close" does="Closes the dialog without creating anything" feature="F130" onClick={() => setDialog(false)} />
            </div>
            <div className="int-mb">
              <div className="int-fl">
                <div className="lb">
                  What is it for?<span>Kept with the project</span>
                </div>
                <div className="int-rcs d4" role="radiogroup" aria-label="What is it for">
                  {DOMAINS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      role="radio"
                      aria-checked={domain === d.id}
                      className="int-rc"
                      data-does={'Sets the domain to ' + d.name}
                      data-feature="F130"
                      onClick={() => setDomain(d.id)}
                    >
                      <b>
                        <Icon name={d.icon} size={14} />
                        {d.name}
                      </b>
                      {d.sub}
                    </button>
                  ))}
                </div>
              </div>
              <div className="int-fl">
                <div className="lb">
                  What do you want to build?<span>20 to 4,000 characters</span>
                </div>
                <div className="int-fi ta">{ideaBox(4)}</div>
                <div className="int-fh">
                  <span>{ideaLength(idea)} / 4,000</span>
                </div>
              </div>
              {actionError ? <Alert title={actionError.title} detail={actionError.detail} /> : null}
            </div>
            <div className="int-mf">
              <span className="int-hint">{domain === null ? 'Choose what it is for first.' : 'The name comes from your idea.'}</span>
              <span className="sp-fill" />
              <IntakeBtn label="Cancel" cls="plain" does="Closes the dialog without creating anything" feature="F130" onClick={() => setDialog(false)} />
              <button
                type="button"
                className="sp-btn ink"
                disabled={creating || !ideaFits(idea) || domain === null}
                data-does="Creates the project and opens its Planning stage; disabled until a domain is chosen and the idea has 20 characters"
                data-feature="F130"
                onClick={() => void create()}
              >
                Create project
                <span className="int-k">⌘↵</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
