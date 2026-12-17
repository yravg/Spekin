import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SignOutButton } from '../auth/SignOutButton';
import { nameProblem, NAME_MAX, liveProjects, type LiveList, type LiveProject, type LiveProjects } from '../data/live';
import { useLayoutTier } from '../mobile/layoutTier';
import { LiveMobileHome } from '../mobile/LiveMobileHome';
import { Icon } from '../ui/Icon';
import { IntakeIcon } from './IntakeIcon';
import { sampleData } from '../data/source';
import { liveLinks, type LinkedFolder, type LinkedFolders } from '../data/links';
import { liveSettings } from '../data/settings';
import { LinkedCard, LinkedStrip, LinkFolderDialog } from './LinkFolder';
import { DOMAINS, IntakeBtn, IntakeIconBtn, ProjectCard, ProjectThumb, type CreateDomain } from './ProjectsHome';
import { STAGE_NAMES, StageProgress } from './StageProgress';
import {
  applyDomainStarter,
  attachmentKind,
  combineIdeaWithAttachments,
  formatBytes,
  IDEA_MAX,
  isBinaryTextExcerpt,
  matchesDemoFilter,
  matchesProjectFilter,
  mergeRecentProjects,
  type ProjectStatusFilter,
  type PromptAttachment,
  type UnifiedProjectItem,
} from './home-helpers';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// S27 / S78 Projects home in live mode (Item 105): unified Recent projects (native + linked folders,
// newest first), reconciled stage progress dots with hover/focus tooltips, S Spekin brand header,
// workspace settings nav, project search & filtering (Cmd/Ctrl+K), linked folder status in footer,
// prompt context attachments, empty-state Resume CTA, and Start-from template chip pre-fill.

export type LiveHomeView = 'home' | 'all' | 'first' | 'restore';

const IDEA_MIN = 20;
const ideaLength = (idea: string) => [...idea.trim()].length;
const ideaFits = (idea: string) => ideaLength(idea) >= IDEA_MIN && ideaLength(idea) <= IDEA_MAX;
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const domainName = (p: LiveProject) => DOMAINS.find((d) => d.id === p.domain)?.name ?? 'No domain chosen';

const STATUS_FILTERS: { id: ProjectStatusFilter; label: string }[] = [
  { id: 'all', label: 'All statuses' },
  { id: 'progress', label: 'In progress' },
  { id: 'ready', label: 'Ready' },
  { id: 'not_started', label: 'Not started' },
  { id: 'linked', label: 'Linked' },
];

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
  capture?: LinkedFolder['capture'];
  gone?: boolean;
  menuOpen: boolean;
  onOpen: () => void;
  onMenu: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onRename: () => void;
  onDuplicate?: () => void;
}) {
  const { project: p, capture, gone, menuOpen, onOpen, onMenu, onDelete, onRestore, onRename, onDuplicate } = props;
  const marks = STAGE_NAMES.map((name, i) => ({ name: p.stages[i]?.name ?? name, tone: p.stages[i]?.st ?? ('ring' as const) }));
  const isEmpty = !p.idea.trim() || marks.every((m) => m.tone === 'ring');
  const primaryLabel = !p.idea.trim() ? 'Continue setup' : 'Resume';
  return (
    <article className={'int-card' + (gone ? ' gone' : '')} data-project={p.id}>
      <div className="int-thw">
        <button type="button" className="int-th" aria-label={'Open ' + p.name} data-does={'Opens ' + p.name} data-feature="F126" onClick={onOpen}>
          <ProjectThumb thumb="empty" capture={capture ?? p.capture} projectName={p.name} />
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
          <IntakeIconBtn icon="more" label={'Actions for ' + p.name} does="Opens the card menu: Open, Rename, Duplicate or Delete" feature="F135" onClick={onMenu} />
        )}
        {menuOpen ? (
          <div className="ap-menu ap-live-menu" role="menu" aria-label={'Actions for ' + p.name} data-feature="F135">
            <button type="button" role="menuitem" className="ap-menu-it" data-does={'Opens ' + p.name} data-feature="F135" onClick={onOpen}>
              Open
            </button>
            <button type="button" role="menuitem" className="ap-menu-it" data-does={'Opens Rename: give ' + p.name + ' a new name'} data-feature="F135" onClick={onRename}>
              Rename
            </button>
            {onDuplicate ? (
              <button type="button" role="menuitem" className="ap-menu-it" data-does={'Creates a copy of ' + p.name} data-feature="F135" onClick={onDuplicate}>
                Duplicate
              </button>
            ) : null}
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
        <StageProgress marks={marks} />
        <div className="int-cf">
          <span>Created {day(p.createdAt)}</span>
          {!gone && isEmpty ? (
            <IntakeBtn
              label={primaryLabel}
              sm
              cls="ink"
              does={'Opens ' + p.name + ' directly in Planning to continue setup'}
              feature="F741"
              onClick={onOpen}
            />
          ) : null}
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
  const asked = (useLocation().state ?? {}) as { dialog?: 'new' | 'link'; view?: 'restore'; showLink?: string };
  const [view, setView] = useState<LiveHomeView>(asked.view ?? (asked.showLink ? 'all' : initialView));
  const [list, setList] = useState<LiveList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
  const [dialog, setDialog] = useState(asked.dialog === 'new');
  const [domain, setDomain] = useState<CreateDomain | null>(null);
  const [idea, setIdea] = useState('');
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<LiveProject | null>(null);
  const [newName, setNewName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [linkDialog, setLinkDialog] = useState(asked.dialog === 'link');
  const [linked, setLinked] = useState<LinkedFolder[] | null>(null);
  const [showLink, setShowLink] = useState<string | null>(asked.showLink ?? null);
  const [manageLinksOpen, setManageLinksOpen] = useState(false);
  const [relinking, setRelinking] = useState<LinkedFolder | null>(null);
  const [relinkPath, setRelinkPath] = useState('');
  const [relinkError, setRelinkError] = useState<string | null>(null);
  const [defaultStoragePath, setDefaultStoragePath] = useState('');
  useEffect(() => {
    let active = true;
    if (typeof fetch === 'function') {
      void liveSettings
        .get()
        .then((s) => {
          if (active && s.default_storage_path) setDefaultStoragePath(s.default_storage_path);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, []);
  // P1.5 Search & Filtering state
  const [searchQuery, setSearchQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState<CreateDomain | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ProjectStatusFilter>('all');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<PromptAttachment[]>([]);
  attachmentsRef.current = attachments;

  const openLink = (id: string) => navigate('/l/' + encodeURIComponent(id));
  const tier = useLayoutTier();

  useEffect(() => {
    return () => {
      for (const a of attachmentsRef.current) {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }
    };
  }, []);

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
    const cardEl = [...document.querySelectorAll<HTMLElement>('[data-link]')].find((el) => el.dataset.link === showLink);
    if (!cardEl) return;
    cardEl.scrollIntoView?.({ block: 'center' });
    cardEl.focus();
    setShowLink(null);
  }, [showLink, linked, view]);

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
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
        return;
      }
      if (e.key !== 'Escape') return;
      setDialog(false);
      setLinkDialog(false);
      setManageLinksOpen(false);
      setRelinking(null);
      setMenu(null);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const open = (id: string) => navigate('/p/' + encodeURIComponent(id) + '/planning');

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
      const submittedIdea = combineIdeaWithAttachments(idea, attachments);
      const id = await projects.create(domain, submittedIdea);
      if (attachments.length > 0 && projects.uploadAttachments) {
        await projects.uploadAttachments(
          id,
          attachments.map((a) => ({
            name: a.name,
            kind: a.kind,
            ...(a.mime ? { mime: a.mime } : {}),
            ...(a.base64 ? { base64: a.base64 } : {}),
            ...(a.text ? { text: a.text } : {}),
          })),
        );
      }
      for (const a of attachments) {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }
      setAttachments([]);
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

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    const added: PromptAttachment[] = await Promise.all(
      files.slice(0, 6).map(async (f, idx) => {
        const kind = attachmentKind(f.name, f.type);
        const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
        let previewUrl: string | undefined;
        let excerpt: string | undefined;
        let base64: string | undefined;
        let text: string | undefined;
        if (kind === 'image' && typeof URL.createObjectURL === 'function') {
          previewUrl = URL.createObjectURL(f);
        }
        if (f.size <= 10 * 1024 * 1024 && typeof f.arrayBuffer === 'function') {
          try {
            base64 = bytesToBase64(new Uint8Array(await f.arrayBuffer()));
          } catch {
            // ignore unreadable binary
          }
        }
        if (kind !== 'image' && !isPdf && f.size <= 512 * 1024 && typeof f.text === 'function') {
          try {
            const full = await f.text();
            if (!isBinaryTextExcerpt(full)) {
              text = full;
              excerpt = full.slice(0, 400);
            }
          } catch {
            // ignore unreadable binary
          }
        }
        return {
          id: `${Date.now()}-${idx}-${f.name}`,
          name: f.name,
          size: f.size,
          kind,
          ...(f.type ? { mime: f.type } : {}),
          ...(previewUrl ? { previewUrl } : {}),
          ...(excerpt ? { excerpt } : {}),
          ...(base64 ? { base64 } : {}),
          ...(text !== undefined ? { text } : {}),
        };
      }),
    );
    setAttachments((prev) => [...prev, ...added].slice(0, 8));
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }

  function pickDomainChip(next: CreateDomain) {
    setDomain(next);
    setIdea((cur) => applyDomainStarter(cur, next));
  }

  async function unlinkFolder(folder: LinkedFolder) {
    if (!links.unlink) return;
    setActionError(null);
    try {
      await links.unlink(folder.id);
      await readLinks();
    } catch (error) {
      setActionError({ title: 'Could not unlink folder', detail: said(error) });
    }
  }

  async function saveRelink() {
    if (!relinking || !links.relink || !relinkPath.trim()) return;
    setRelinkError(null);
    try {
      await links.relink(relinking.id, relinkPath.trim());
      setRelinking(null);
      setRelinkPath('');
      await readLinks();
    } catch (error) {
      setRelinkError(said(error));
    }
  }

  const live = list?.live ?? [];
  const linkedList = linked ?? [];
  /** Engine-only ghosts stay openable but do not inflate the Projects badge or Recent rail. */
  const trackedLive = useMemo(() => live.filter((p) => p.tracked), [live]);
  const merged = useMemo(() => mergeRecentProjects(trackedLive, linkedList), [trackedLive, linkedList]);
  const recent = merged.slice(0, 5);
  const deleted = list?.deleted ?? [];
  const linkedCount = linkedList.length;
  const missingLinks = linkedList.filter((f) => !f.present);
  const primaryLink = linkedList[0] ?? null;
  const total = trackedLive.length + linkedCount;
  const isFirst = list !== null && (view === 'first' || view === 'home') && trackedLive.length === 0 && linkedCount === 0;
  const showDeleted = view === 'restore';
  const hasActiveFilter = searchQuery.trim().length > 0 || domainFilter !== 'all' || statusFilter !== 'all';

  const filteredMerged = useMemo(
    () => merged.filter((item) => matchesProjectFilter(item, searchQuery, domainFilter, statusFilter)),
    [merged, searchQuery, domainFilter, statusFilter],
  );
  const filteredDemos = useMemo(
    () =>
      hasActiveFilter
        ? sampleData.INTAKE_PROJECTS.filter((d) => matchesDemoFilter(d, searchQuery, domainFilter, statusFilter))
        : sampleData.INTAKE_PROJECTS,
    [hasActiveFilter, searchQuery, domainFilter, statusFilter],
  );
  const filteredDeleted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return deleted;
    return deleted.filter((p) => `${p.name} ${p.idea}`.toLowerCase().includes(q));
  }, [deleted, searchQuery]);

  const recentGridItems = hasActiveFilter ? filteredMerged : recent;
  const matchingCount = recentGridItems.length + filteredDemos.length;

  const clearFilters = () => {
    setSearchQuery('');
    setDomainFilter('all');
    setStatusFilter('all');
  };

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

  const attachmentStrip = attachments.length ? (
    <div className="int-att-list" data-feature="F740" aria-label="Attached context files">
      {attachments.map((a) => (
        <span key={a.id} className="sp-cchip int-att-chip">
          {a.previewUrl ? (
            <img src={a.previewUrl} alt="" className="int-att-thumb" />
          ) : (
            <Icon name={a.kind === 'code' ? 'code' : 'doc'} size={12} />
          )}
          <span className="int-att-name">{a.name}</span>
          <span className="r">{formatBytes(a.size)}</span>
          <button
            type="button"
            aria-label={'Remove ' + a.name}
            data-does={'Removes attached reference ' + a.name}
            data-feature="F740"
            onClick={() => removeAttachment(a.id)}
          >
            <Icon name="x" size={11} />
          </button>
        </span>
      ))}
    </div>
  ) : null;

  const demoStrip = filteredDemos.length ? (
    <div className="int-strip" data-demos="" data-feature="F124">
      <div className="int-sh">
        <b>{hasActiveFilter ? `Demo projects (${filteredDemos.length})` : 'Demo projects'}</b>
      </div>
      <div className="int-grid">
        {filteredDemos.map((p) => (
          <ProjectCard key={p.id} project={p} onOpen={() => navigate('/p/' + encodeURIComponent(p.id) + '/design')} onRestore={() => undefined} />
        ))}
      </div>
    </div>
  ) : null;

  const linkedById = useMemo(() => new Map(linkedList.map((f) => [f.id, f])), [linkedList]);

  const card = (p: LiveProject) => (
    <LiveCard
      key={p.id}
      project={p}
      capture={p.capture ?? (p.linkId ? linkedById.get(p.linkId)?.capture ?? null : null)}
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
      {...(projects.duplicate
        ? {
            onDuplicate: () =>
              void write('The project was not duplicated', async () => {
                await projects.duplicate!(p);
              }),
          }
        : {})}
    />
  );

  const renderUnifiedCard = (item: UnifiedProjectItem) =>
    item.kind === 'link' ? <LinkedCard key={'link:' + item.id} folder={item.folder} onOpen={() => openLink(item.id)} /> : card(item.project);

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
    <div className="int-chips" data-feature="F742">
      <span className="lb">Start from</span>
      {DOMAINS.map((d) => (
        <button
          key={d.id}
          type="button"
          className="int-chip"
          aria-pressed={domain === d.id}
          data-does={'Selects ' + d.name + ' and pre-fills a starter prompt if the box is empty'}
          data-feature="F742"
          onClick={() => pickDomainChip(d.id)}
        >
          <Icon name={d.icon} size={14} />
          {d.name}
        </button>
      ))}
      {domain ? (
        <span className="int-chip-sel" data-selected-domain={domain}>
          Selected: {DOMAINS.find((d) => d.id === domain)?.name}
        </span>
      ) : null}
    </div>
  );

  const searchFilterBar = (
    <div className="int-sbar" data-feature="F738" role="search" aria-label="Search and filter projects">
      <label className="int-sfield">
        <Icon name="search" size={14} />
        <input
          ref={searchInputRef}
          type="search"
          className="int-sinput"
          aria-label="Search projects"
          placeholder="Search projects by name, domain, or status…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <kbd className="sp-kbd">⌘K</kbd>
      </label>
      <div className="int-sfilters">
        <select
          className="int-sselect"
          aria-label="Filter by domain"
          value={domainFilter}
          onChange={(e) => setDomainFilter(e.target.value as CreateDomain | 'all')}
        >
          <option value="all">All domains</option>
          {DOMAINS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {STATUS_FILTERS.map((sf) => (
          <button
            key={sf.id}
            type="button"
            className="int-chip"
            aria-pressed={statusFilter === sf.id}
            data-does={'Filters projects by status: ' + sf.label}
            data-feature="F738"
            onClick={() => setStatusFilter(sf.id)}
          >
            {sf.label}
          </button>
        ))}
        {hasActiveFilter ? (
          <IntakeBtn label="Clear filters" sm cls="plain" does="Clears search query and filters" feature="F738" onClick={clearFilters} />
        ) : null}
      </div>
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
        onDomain={pickDomainChip}
        onDialog={setDialog}
        onMenu={setMenu}
        onShowDeleted={(show) => setView(show ? 'restore' : 'home')}
        onCreate={(run) => (run ? start() : void create())}
        onOpen={open}
        onDelete={(p) => void write('The project was not deleted', () => projects.remove(p))}
        onRestore={(p) => void write('The project was not restored', () => projects.restore(p.id))}
        {...(projects.duplicate
          ? {
              onDuplicate: (p: LiveProject) =>
                void write('The project was not duplicated', async () => {
                  await projects.duplicate!(p);
                }),
            }
          : {})}
      />
    );
  }

  return (
    <div className="ap-root" data-screen="S27" data-live-home={list ? 'ready' : loadError ? 'failed' : 'loading'}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept="image/*,.md,.txt,.json,.ts,.tsx,.js,.jsx,.rs,.css,.html,.yaml,.yml,.pdf"
        onChange={(e) => void handleFiles(e)}
      />
      <div className="int-app">
        <header className="sp-top">
          <span className="sp-mark" aria-hidden="true">
            S
          </span>
          <span className="int-crumb" data-feature="F737">
            Spekin
          </span>
          <span className="sp-fill" />
          <SignOutButton showEmail />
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
              r.kind === 'link' ? (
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
                  <i className={'dot ' + r.tone} />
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
              <button
                type="button"
                className="int-nav"
                data-does="Opens Workspace Settings: LLM provider, API keys, coding hand-off and storage path"
                data-feature="F743"
                onClick={() => navigate('/settings')}
              >
                <IntakeIcon name="sliders" size={16} />
                Settings
              </button>
              <div
                className={'int-user int-user-status' + (missingLinks.length ? ' warn' : '')}
                data-feature="F739"
                data-linked-status={missingLinks.length ? 'missing' : linkedCount ? 'connected' : 'none'}
              >
                <Icon name={linkedCount ? 'link' : 'lock'} size={15} />
                <span className="int-user-txt">
                  <b>
                    {missingLinks.length
                      ? 'Folder missing'
                      : linkedCount
                        ? `This computer · ${linkedCount} linked`
                        : 'This computer'}
                  </b>
                  <span className="int-user-path" title={primaryLink?.path ?? undefined}>
                    {missingLinks.length
                      ? missingLinks[0]!.path
                      : primaryLink
                        ? primaryLink.path
                        : 'Your projects are kept here'}
                  </span>
                </span>
                {linkedCount ? (
                  <IntakeBtn
                    label={missingLinks.length ? 'Relink' : 'Manage'}
                    sm
                    cls={missingLinks.length ? 'ink' : 'plain'}
                    does={missingLinks.length ? 'Opens manual Relink for missing linked folder' : 'Manages linked folders: open, change path, or unlink'}
                    feature="F739"
                    onClick={() => {
                      if (missingLinks.length) {
                        setRelinking(missingLinks[0]!);
                        setRelinkPath(missingLinks[0]!.path);
                        setRelinkError(null);
                      } else {
                        setManageLinksOpen(true);
                      }
                    }}
                  />
                ) : null}
              </div>
            </div>
          </nav>

          <section className="int-main" aria-label={isFirst ? 'Start' : showDeleted ? 'Recently deleted' : view === 'all' ? 'All projects' : 'Home'}>
            {loadError ? <Alert title="Your projects could not be read" detail={loadError + ' Check that npm run app is still running.'} onRetry={() => void read()} /> : null}
            {actionError && !dialog ? <Alert title={actionError.title} detail={actionError.detail} /> : null}
            {missingLinks.length ? (
              <div className="sp-banner warn" role="alert" data-feature="F739" data-missing-link-banner="">
                <span className="ib">
                  <Icon name="alert" size={16} />
                </span>
                <p>
                  <b>Linked folder missing.</b> <code>{missingLinks[0]!.path}</code> was not found on this computer. Relink it to its new path or unlink it.
                </p>
                <IntakeBtn
                  label="Relink"
                  sm
                  cls="ink"
                  does="Opens manual Relink for the missing folder; never auto-searches disk"
                  feature="F739"
                  onClick={() => {
                    setRelinking(missingLinks[0]!);
                    setRelinkPath(missingLinks[0]!.path);
                    setRelinkError(null);
                  }}
                />
                {links.unlink ? (
                  <IntakeBtn
                    label="Unlink"
                    sm
                    cls="plain"
                    does="Unlinks the missing folder record without touching files on disk"
                    feature="F739"
                    onClick={() => void unlinkFolder(missingLinks[0]!)}
                  />
                ) : null}
              </div>
            ) : null}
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
                    {attachmentStrip}
                    <div className="int-cr">
                      <button
                        type="button"
                        className="sp-btn plain sm"
                        data-does="Opens file picker to attach wireframes, images, PRDs, Markdown specs or code snippets"
                        data-feature="F740"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Icon name="clip" size={14} />
                        Attach files
                      </button>
                      <span className="sp-fill" />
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
                <div className="int-strip" data-feature="F735">
                  <div className="int-sh">
                    <b>{hasActiveFilter ? `Matching projects (${matchingCount})` : 'Recent projects'}</b>
                    <IntakeBtn label={'View all ' + total} sm cls="plain" does="Opens All projects" feature="F125" onClick={() => setView('all')} />
                  </div>
                  {searchFilterBar}
                  <div className="int-grid" data-recent-grid="">
                    {hasActiveFilter ? (
                      matchingCount ? (
                        <>
                          {recentGridItems.map(renderUnifiedCard)}
                          {filteredDemos.map((p) => (
                            <ProjectCard key={'demo:' + p.id} project={p} onOpen={() => navigate('/p/' + encodeURIComponent(p.id) + '/design')} onRestore={() => undefined} />
                          ))}
                        </>
                      ) : (
                        <p className="ap-live-hint">No projects match your search or filter.</p>
                      )
                    ) : recentGridItems.length ? (
                      recentGridItems.map(renderUnifiedCard)
                    ) : (
                      <p className="ap-live-hint">No projects match your search or filter.</p>
                    )}
                  </div>
                </div>
                {hasActiveFilter ? null : demoStrip}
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
                {!showDeleted ? searchFilterBar : null}
                <div className="int-grid" data-feature="F125">
                  {showDeleted ? filteredDeleted.map(card) : filteredMerged.filter((i) => i.kind === 'live').map((i) => card(i.project))}
                  {showDeleted ? null : (
                    <button type="button" className="int-new" data-does="Opens the Create project dialog" data-feature="F130" onClick={() => setDialog(true)}>
                      <IntakeIcon name="plus" size={20} />
                      <b>New project</b>
                      Pick a domain, then describe the idea
                    </button>
                  )}
                </div>
                {showDeleted && !filteredDeleted.length ? <p className="ap-live-hint">Nothing was deleted.</p> : null}
                {showDeleted ? null : (
                  <LinkedStrip
                    folders={
                      hasActiveFilter
                        ? filteredMerged.filter((i): i is Extract<UnifiedProjectItem, { kind: 'link' }> => i.kind === 'link').map((i) => i.folder)
                        : linked
                    }
                    onOpen={openLink}
                  />
                )}
                {showDeleted ? null : demoStrip}
              </div>
            )}
          </section>
        </div>

        {linkDialog ? (
          <LinkFolderDialog
            links={links}
            defaultStoragePath={defaultStoragePath}
            onClose={() => setLinkDialog(false)}
            onLinked={() => void readLinks()}
            onOpen={(id) => {
              setLinkDialog(false);
              openLink(id);
            }}
          />
        ) : null}

        {manageLinksOpen ? <div className="int-scrim" onClick={() => setManageLinksOpen(false)} /> : null}
        {manageLinksOpen ? (
          <div className="int-mod" role="dialog" aria-label="Linked folders status" data-feature="F739">
            <div className="int-mh">
              <b>Linked folders</b>
              <span>{linkedCount} connected on this computer</span>
              <span className="sp-fill" />
              <IntakeIconBtn icon="x" label="Close" does="Closes linked folders status" feature="F739" onClick={() => setManageLinksOpen(false)} />
            </div>
            <div className="int-mb">
              {linkedList.map((f) => (
                <div key={f.id} className="int-link-row">
                  <div className="int-link-info">
                    <b>{f.name}</b>
                    <code>{f.path}</code>
                    <span>{f.present ? f.git : 'Folder not found'}</span>
                  </div>
                  <div className="int-link-acts">
                    <IntakeBtn
                      label="Open"
                      sm
                      cls="ghost"
                      does={'Opens linked project ' + f.name}
                      feature="F626"
                      onClick={() => {
                        setManageLinksOpen(false);
                        openLink(f.id);
                      }}
                    />
                    {links.relink ? (
                      <IntakeBtn
                        label="Change path"
                        sm
                        cls="plain"
                        does={'Changes the linked path for ' + f.name}
                        feature="F739"
                        onClick={() => {
                          setManageLinksOpen(false);
                          setRelinking(f);
                          setRelinkPath(f.path);
                          setRelinkError(null);
                        }}
                      />
                    ) : null}
                    {links.unlink ? (
                      <IntakeBtn
                        label="Unlink"
                        sm
                        cls="plain"
                        does={'Unlinks ' + f.name + ' without touching files on disk'}
                        feature="F739"
                        onClick={() => void unlinkFolder(f)}
                      />
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
            <div className="int-mf">
              <IntakeBtn
                label="Link another folder"
                cls="ghost"
                does="Opens Link a folder dialog"
                feature="LINK"
                onClick={() => {
                  setManageLinksOpen(false);
                  setLinkDialog(true);
                }}
              />
              <span className="sp-fill" />
              <IntakeBtn label="Done" cls="ink" does="Closes linked folders status" feature="F739" onClick={() => setManageLinksOpen(false)} />
            </div>
          </div>
        ) : null}

        {relinking ? <div className="int-scrim" onClick={() => setRelinking(null)} /> : null}
        {relinking ? (
          <div className="int-mod" role="dialog" aria-label="Relink folder" data-feature="F739">
            <div className="int-mh">
              <b>Relink folder</b>
              <span>{relinking.name}</span>
              <span className="sp-fill" />
              <IntakeIconBtn icon="x" label="Close" does="Closes Relink without changing the path" feature="F739" onClick={() => setRelinking(null)} />
            </div>
            <div className="int-mb">
              <p className="ap-link-hint">Enter the new path for this folder on this computer. Spekin never searches your disk automatically.</p>
              <label className="int-fl">
                <span className="lb">New folder path</span>
                <span className="int-fi">
                  <input
                    className="ap-live-name"
                    aria-label="New folder path"
                    value={relinkPath}
                    autoFocus
                    onChange={(e) => setRelinkPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveRelink();
                      if (e.key === 'Escape') setRelinking(null);
                    }}
                  />
                </span>
              </label>
              {relinkError ? <Alert title="Could not relink folder" detail={relinkError} /> : null}
            </div>
            <div className="int-mf">
              <span className="sp-fill" />
              <IntakeBtn label="Cancel" cls="plain" does="Closes Relink without changing the path" feature="F739" onClick={() => setRelinking(null)} />
              <IntakeBtn label="Save path" cls="ink" does="Updates the linked folder path" feature="F739" onClick={() => void saveRelink()} />
            </div>
          </div>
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
                      onClick={() => pickDomainChip(d.id)}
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
                {attachmentStrip}
                <div className="int-fh">
                  <button
                    type="button"
                    className="sp-btn plain sm"
                    data-does="Attaches reference files (images, PRDs, Markdown, code) to the new project prompt"
                    data-feature="F740"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Icon name="clip" size={14} />
                    Attach files
                  </button>
                  <span className="sp-fill" />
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
