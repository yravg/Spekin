// Structured stage views for S59 Linked project (Item 71): Planning, Specification (PRD reader),
// Design (boards & assets), 04-07 Build stages (grouped modules), grouped searchable Files tab,
// and read-only File viewer. All backed by the linked folder's real files via StageReader.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router';
import type { FileContentView } from '@spekin/contracts';
import type { StageReader, StageView } from './stage-data';
import { useStageLayout } from './StageLayout';
import { designPath } from '../shell/designPath';
import { AssetThumb, BoardThumb, Thumb } from '../ui/Thumb';
import { dataMode, isDemoProjectId } from '../data/source';
import { Markdown } from '../planning/Markdown';

const SAMPLE_STAGE_IDS = new Set(['meranti-yard', 'meranti-live', 'meranti-site', 'old-site']);
const isSampleStageFixture = (id?: string) =>
  dataMode() !== 'api' && Boolean(id && (SAMPLE_STAGE_IDS.has(id) || isDemoProjectId(id)));
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import {
  baseName,
  buildFolderTree,
  classifyDesignFiles,
  cleanFiles,
  collectFolderPaths,
  findFolderNode,
  groupByDir,
  isHtmlPreviewFile,
  isImageFile,
  isMarkdown,
  pickPrimaryPlanDoc,
  pickPrimarySpecDoc,
  plural,
  STAGES_META,
  stageNumber,
  type FolderNode,
} from '../linked/linked-helpers';

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Hook that loads one file from the linked folder on demand. */
function useStageDoc(source: StageReader, linkId: string, path: string | null) {
  const [doc, setDoc] = useState<{ path: string; data: FileContentView } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!path) {
      setDoc(null);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    source.content(linkId, path).then(
      (data) => {
        if (!live) return;
        setDoc({ path, data });
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setDoc({
          path,
          data: { path, content: 'Could not read the file: ' + said(e), truncated: false, binary: false },
        });
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [source, linkId, path]);

  return { doc: doc?.path === path ? doc.data : null, loading };
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico']);
function isImageAsset(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTS.has(ext);
}

function usePeekSnippets(reader: StageReader | null, projectId: string | undefined, paths: string[], enabled: boolean) {
  const [snippets, setSnippets] = useState<Record<string, string>>({});
  const key = enabled ? paths.slice(0, 36).join('\n') : '';
  useEffect(() => {
    if (!enabled || !reader || !projectId || !key) return;
    let live = true;
    const targets = key.split('\n').filter(Boolean);
    for (const p of targets) {
      reader.content(projectId, p).then(
        (res) => {
          if (!live) return;
          const line = res.binary
            ? 'Binary asset'
            : res.content
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .slice(0, 2)
                .join(' · ')
                .slice(0, 140) || '(empty file)';
          setSnippets((prev) => (prev[p] === line ? prev : { ...prev, [p]: line }));
        },
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [enabled, reader, projectId, key]);
  return snippets;
}

export function TasksCard({ view }: { view: StageView }) {
  // F719 is the same card on every project; with no task list it says so instead of disappearing.
  if (!view.tasks.length)
    return (
      <div className="lp-card" data-feature="F719">
        <div className="lp-sh">
          <b>Tasks</b>
          <span>none yet</span>
        </div>
        <p className="lp-empty">No task list yet: tasks.json in a linked folder, ledger tickets in a native project.</p>
      </div>
    );
  return (
    <>
      {view.tasks.map((t) => (
        <div key={t.path} className="lp-card" data-feature="F719">
          <div className="lp-sh">
            <b>Task list</b>
            <span>
              {t.path} · {t.items.filter((i) => i.done).length} of {t.items.length} done
            </span>
          </div>
          <ul role="list" className="lp-tasks">
            {t.items.map((i, n) => (
              <li key={n} className={i.done ? 'done' : ''}>
                <i aria-hidden="true">{i.done ? <Icon name="check" size={12} stroke={2.5} /> : null}</i>
                {i.text}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** 01 Planning: structured overview with highlighted plan/roadmap markdown, task lists, and doc cards. */
export function PlansPart({
  view,
  files,
  source,
  onOpenFile,
  onShowFiles,
}: {
  view: StageView;
  files: string[];
  source: StageReader;
  onOpenFile: (path: string) => void;
  onShowFiles: (filter?: string) => void;
}) {
  const layout = useStageLayout();
  const isUnlinkedNative = layout?.kind === 'native' && !view.path;
  const mdFiles = useMemo(() => files.filter(isMarkdown), [files]);
  const primary = useMemo(() => pickPrimaryPlanDoc(files), [files]);
  const [selectedDoc, setSelectedDoc] = useState<string | null>(primary);
  useEffect(() => {
    setSelectedDoc(primary);
  }, [primary, view.id]);

  const sampleParity = isSampleStageFixture(view.id);
  const activePath = selectedDoc && mdFiles.includes(selectedDoc) ? selectedDoc : primary;
  const { doc, loading } = useStageDoc(source, view.id, activePath);
  const groups = useMemo(() => groupByDir(files), [files]);
  const [showAllGroups, setShowAllGroups] = useState(false);
  const [peekPlans, setPeekPlans] = useState(false);
  const visibleGroups = showAllGroups ? groups : groups.slice(0, 6);
  const visiblePlanFiles = useMemo(() => visibleGroups.flatMap(([, list]) => list.slice(0, 4)), [visibleGroups]);
  const planSnippets = usePeekSnippets(source, view.id, visiblePlanFiles, peekPlans && !sampleParity);

  return (
    <>
      <div className="lp-shd">
        <div className="lp-shd-t">
          <div className="lp-shd-row">
            <h1>01 Planning</h1>
            <Pill tone={files.length ? 'ok' : 'mute'} label={plural(files.length, 'file')} />
          </div>
          <p>Project goals, roadmaps, planning notes and task lists read in place from the project files.</p>
        </div>
      </div>


      {mdFiles.length > 0 ? (
        <>
          <div className="lp-docbar" role="group" aria-label="Planning documents" data-feature="F723">
            <span className="lp-docbar-lbl">Docs</span>
            {mdFiles.slice(0, 8).map((p) => (
              <button
                key={p}
                type="button"
                className="lp-docbtn"
                aria-pressed={p === activePath}
                data-does={'Reads ' + p + ' in the Planning view'}
                data-feature="F723"
                onClick={() => setSelectedDoc(p)}
              >
                <Icon name="doc" size={12} />
                <span>{baseName(p)}</span>
              </button>
            ))}
            {mdFiles.length > 8 ? (
              <button
                type="button"
                className="sp-btn plain sm"
                data-does="Opens the grouped Files tab to browse all planning documents"
                data-feature="F723"
                onClick={() => onShowFiles()}
              >
                +{mdFiles.length - 8} more
              </button>
            ) : null}
          </div>

          <div className="lp-md" data-feature="F628">
            <div className="lp-sh" style={{ marginBottom: 12 }}>
              <b>{activePath}</b>
              <span>{isUnlinkedNative ? 'read-only · saved in Spekin' : 'read-only · from the folder'}</span>
              <span className="sp-fill" />
              {activePath ? (
                <button
                  type="button"
                  className="sp-btn ghost sm"
                  data-does={'Opens ' + activePath + ' in the full read-only file viewer'}
                  data-feature="F631"
                  onClick={() => onOpenFile(activePath)}
                >
                  Open source
                </button>
              ) : null}
            </div>
            {loading ? (
              <p className="lp-empty">Reading {activePath}…</p>
            ) : doc && !doc.binary ? (
              <div className="sp-doc">
                <Markdown text={doc.content} />
              </div>
            ) : (
              <p className="lp-empty">No planning document content available.</p>
            )}
          </div>
        </>
      ) : (
        <div className="lp-card">
          <p className="lp-empty">
            {isUnlinkedNative
              ? 'No planning documents saved yet. Complete the PRD interview in 01 Planning to generate and accept planning/prd.md.'
              : 'No planning markdown files found in this folder yet. Switch to the Files tab to browse everything in Planning.'}
          </p>
        </div>
      )}

      {groups.length > 1 ? (
        <>
          {!sampleParity ? (
            <div className="lp-sh">
              <b>Planning folders</b>
              <span>{plural(groups.length, 'folder')}</span>
              <span className="sp-fill" />
              <button
                type="button"
                className="sp-btn plain sm"
                aria-pressed={peekPlans}
                data-peek-toggle="plans"
                data-does="Toggles inline peek previews for planning files"
                data-feature="F723"
                onClick={() => setPeekPlans((v) => !v)}
              >
                {peekPlans ? 'Peek: On' : 'Peek: Off'}
              </button>
              {groups.length > 6 ? (
                <button
                  type="button"
                  className="sp-btn plain sm"
                  data-does={showAllGroups ? 'Collapses planning folders to the first 6' : 'Shows all ' + groups.length + ' planning folders'}
                  data-feature="F628"
                  onClick={() => setShowAllGroups((v) => !v)}
                >
                  {showAllGroups ? 'Show fewer' : 'Show all ' + groups.length + ' folders'}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="lp-mgrid">
            {visibleGroups.map(([dir, list]) => (
              <div key={dir} className="lp-mcard">
                <div className="lp-sh">
                  <b>{dir}</b>
                  <span>{plural(list.length, 'file')}</span>
                </div>
                <ul role="list" className="lp-flist">
                  {list.slice(0, 4).map((f) => (
                    <li key={f}>
                      <button
                        type="button"
                        className="lp-file"
                        data-does={'Opens ' + f + ' read-only, from the folder itself'}
                        data-feature="F628"
                        onClick={() => onOpenFile(f)}
                      >
                        <Icon name="doc" size={14} />
                        <span>{baseName(f)}</span>
                      </button>
                      {!sampleParity && peekPlans && planSnippets[f] ? (
                        <div style={{ fontSize: 11, color: 'var(--ink-3)', paddingLeft: 22, paddingBottom: 4 }}>{planSnippets[f]}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {list.length > 4 ? (
                  <button
                    type="button"
                    className="sp-btn plain sm"
                    data-does={'Filters the Files tab to ' + dir}
                    data-feature="F628"
                    onClick={() => onShowFiles(dir === '(root)' ? '' : dir)}
                  >
                    +{list.length - 4} more in {dir}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

/** 02 Specification: rich PRD / spec markdown reader with compact doc switcher. */
export function SpecPart({
  view,
  files,
  source,
  onOpenFile,
  onShowFiles,
}: {
  view: StageView;
  files: string[];
  source: StageReader;
  onOpenFile: (path: string) => void;
  onShowFiles: () => void;
}) {
  const layout = useStageLayout();
  const specReview = layout?.specReview;
  const isUnlinkedNative = layout?.kind === 'native' && !view.path;
  const mdFiles = useMemo(() => files.filter(isMarkdown), [files]);
  const primary = useMemo(() => pickPrimarySpecDoc(files), [files]);
  const [selectedDoc, setSelectedDoc] = useState<string | null>(primary);
  const [showSource, setShowSource] = useState(false);

  useEffect(() => {
    setSelectedDoc(primary);
    setShowSource(false);
  }, [primary, view.id]);

  const activePath = selectedDoc && mdFiles.includes(selectedDoc) ? selectedDoc : primary;
  const { doc, loading } = useStageDoc(source, view.id, activePath);
  const nextSpecRev = (specReview?.acceptedRevision ?? 0) + 1;
  const headerPill: { tone: 'ok' | 'warn' | 'mute'; label: string } = specReview
    ? specReview.status === 'accepted'
      ? { tone: 'ok', label: 'Accepted r' + specReview.acceptedRevision }
      : specReview.status === 'changed'
        ? { tone: 'warn', label: 'Updated draft · to accept' }
        : specReview.status === 'draft'
          ? { tone: 'warn', label: 'Draft from PRD r' + (specReview.prdRevision ?? 1) }
          : { tone: 'mute', label: 'No spec draft' }
    : { tone: mdFiles.length ? 'ok' : 'mute', label: mdFiles.length ? plural(mdFiles.length, 'spec doc') : 'No spec docs' };
  const headerCopy = specReview
    ? specReview.status === 'accepted'
      ? 'Accepted specification r' +
        specReview.acceptedRevision +
        (specReview.requirementCount ? ' (' + plural(specReview.requirementCount, 'requirement') + ')' : '') +
        '. Contracts in stages 04–07 follow this revision.'
      : specReview.status === 'draft' || specReview.status === 'changed'
        ? 'Specification draft derived from accepted PRD r' +
          (specReview.prdRevision ?? 1) +
          (specReview.requirementCount ? ' (' + plural(specReview.requirementCount, 'requirement') + ')' : '') +
          '. Review the requirements below and accept to generate contracts.'
        : 'Finish and accept the PRD in 01 Planning to generate the specification draft here.'
    : 'Living PRD and specification documents rendered in place from the project files.';

  return (
    <>
      <div className="lp-shd">
        <div className="lp-shd-t">
          <div className="lp-shd-row">
            <h1>02 Specification</h1>
            <Pill tone={headerPill.tone} label={headerPill.label} />
          </div>
          <p>{headerCopy}</p>
        </div>
        {activePath ? (
          <div className="lp-shd-acts">
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={showSource}
              data-does="Switches between rendered Markdown and raw source text"
              data-feature="F631"
              onClick={() => setShowSource((s) => !s)}
            >
              <Icon name={showSource ? 'doc' : 'code'} size={14} />
              {showSource ? 'Rendered' : 'Source'}
            </button>
          </div>
        ) : null}
      </div>

      {specReview && (specReview.status === 'draft' || specReview.status === 'changed') ? (
        <div className="lp-card" data-spec-review="draft" data-feature="F725">
          <div className="lp-sh">
            <b>{specReview.status === 'changed' ? 'Updated specification draft' : 'Specification draft ready to accept'}</b>
            <span>
              r{nextSpecRev} · to accept
              {specReview.requirementCount ? ' · ' + plural(specReview.requirementCount, 'requirement') : ''}
            </span>
          </div>
          <p>
            Accepting saves <code>spec.md</code> as r{nextSpecRev}, creates contracts for 04 Frontend through 07 Testing, and advances the Planning hand-off to Ticket breakdown.
          </p>
          {specReview.error ? <p role="alert">{specReview.error}</p> : null}
          <div className="ap-live-actions">
            <button
              type="button"
              className="sp-btn ink"
              disabled={specReview.busy}
              data-does={'Accepts the specification draft as spec r' + nextSpecRev + ' and generates downstream contracts'}
              data-feature="F725"
              onClick={specReview.onAccept}
            >
              {specReview.busy ? 'Accepting spec…' : 'Accept spec r' + nextSpecRev}
            </button>
            <button
              type="button"
              className="sp-btn ghost"
              data-does="Returns to 01 Planning to inspect the accepted PRD"
              data-feature="F725"
              onClick={specReview.onOpenPlanning}
            >
              Back to Planning
            </button>
          </div>
        </div>
      ) : specReview && specReview.status === 'accepted' ? (
        <div className="lp-card" data-spec-review="accepted" data-feature="F725">
          <div className="lp-sh">
            <b>Specification r{specReview.acceptedRevision} accepted</b>
            <span>
              {specReview.requirementCount ? plural(specReview.requirementCount, 'requirement') + ' · contracts ready' : 'contracts ready'}
            </span>
          </div>
          <p>This accepted specification drives the contracts in 04 Frontend through 07 Testing.</p>
          <div className="ap-live-actions">
            {specReview.onOpenContracts ? (
              <button
                type="button"
                className="sp-btn ink"
                data-does="Opens 04 Frontend to review the contracts generated from this specification"
                data-feature="F725"
                onClick={specReview.onOpenContracts}
              >
                Open 04 Frontend contracts
              </button>
            ) : null}
            <button
              type="button"
              className="sp-btn ghost"
              data-does="Returns to 01 Planning to see the next hand-off step"
              data-feature="F725"
              onClick={specReview.onOpenPlanning}
            >
              Back to Planning
            </button>
          </div>
        </div>
      ) : null}

      {mdFiles.length > 0 ? (
        <>
          <div className="lp-docbar" role="group" aria-label="Specification documents" data-feature="F725">
            <span className="lp-docbar-lbl">Spec docs</span>
            {mdFiles.slice(0, 8).map((p) => (
              <button
                key={p}
                type="button"
                className="lp-docbtn"
                aria-pressed={p === activePath}
                data-does={'Shows ' + p + ' in the Specification reader'}
                data-feature="F725"
                onClick={() => setSelectedDoc(p)}
              >
                <Icon name="req" size={12} />
                <span>{p}</span>
              </button>
            ))}
            {mdFiles.length > 8 ? (
              <button
                type="button"
                className="sp-btn plain sm"
                data-does="Opens the grouped Files tab to browse all specification files"
                data-feature="F725"
                onClick={onShowFiles}
              >
                +{mdFiles.length - 8} more
              </button>
            ) : null}
          </div>

          <div className="lp-md" data-feature="F628">
            <div className="lp-sh" style={{ marginBottom: 12 }}>
              <b>{activePath}</b>
              <span>
                {doc?.truncated
                  ? 'first 256 KB · read-only'
                  : isUnlinkedNative
                    ? specReview?.status === 'accepted'
                      ? 'accepted · r' + specReview.acceptedRevision
                      : 'draft · waiting for accept'
                    : 'read-only · from the folder'}
              </span>
              <span className="sp-fill" />
              {activePath ? (
                <button
                  type="button"
                  className="sp-btn plain sm"
                  data-does={'Opens ' + activePath + ' in the full file viewer'}
                  data-feature="F631"
                  onClick={() => onOpenFile(activePath)}
                >
                  Open file
                </button>
              ) : null}
            </div>
            {loading ? (
              <p className="lp-empty">Reading {activePath}…</p>
            ) : doc && !doc.binary ? (
              showSource ? (
                <pre className="lp-code">
                  {doc.content
                    .replace(/\n$/, '')
                    .split('\n')
                    .map((l, i) => (
                      <span key={i}>
                        <em>{i + 1}</em>
                        {l || ' '}
                      </span>
                    ))}
                </pre>
              ) : (
                <div className="sp-doc">
                  <Markdown text={doc.content} />
                </div>
              )
            ) : (
              <p className="lp-empty">Could not render this specification file.</p>
            )}
          </div>
        </>
      ) : specReview ? (
        <div className="lp-card">
          <p className="lp-empty">No specification draft yet. Complete and accept the PRD in 01 Planning to generate the specification draft here.</p>
          <div className="ap-live-actions">
            <button
              type="button"
              className="sp-btn ink sm"
              data-does="Opens 01 Planning to complete and accept the PRD"
              data-feature="F725"
              onClick={specReview.onOpenPlanning}
            >
              Go to 01 Planning
            </button>
          </div>
        </div>
      ) : (
        <div className="lp-card">
          <p className="lp-empty">No PRD or specification markdown files were detected in this folder yet. Add a PRD.md or spec document and click Refresh.</p>
        </div>
      )}
    </>
  );
}

const BOARDS_INITIAL = 16;
const ASSETS_INITIAL = 12;
const TOKENS_INITIAL = 12;
const DESIGN_PAGE_STEP = 24;

function DesignCollectionCard({
  title,
  unit,
  items,
  initialLimit,
  filterLabel,
  listLabel,
  resetKey,
  dataCollection,
  peek,
  peekIcon,
  onTogglePeek,
  sampleParity = false,
  renderItem,
}: {
  title: string;
  unit: string;
  items: readonly string[];
  initialLimit: number;
  filterLabel: string;
  listLabel: string;
  resetKey: string;
  dataCollection: 'boards' | 'assets';
  peek: boolean;
  peekIcon: 'frame' | 'image';
  onTogglePeek: () => void;
  sampleParity?: boolean;
  renderItem: (path: string) => React.ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(initialLimit);

  useEffect(() => {
    setQuery('');
    setLimit(initialLimit);
  }, [resetKey, initialLimit]);

  const trimmed = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (trimmed ? items.filter((p) => p.toLowerCase().includes(trimmed)) : items),
    [items, trimmed],
  );
  const visible = useMemo(
    () => (trimmed ? filtered : filtered.slice(0, limit)),
    [filtered, limit, trimmed],
  );

  const hasOverflow = items.length > initialLimit;
  const remaining = Math.max(0, filtered.length - visible.length);
  const nextBatch = Math.min(DESIGN_PAGE_STEP, remaining);
  const isExpanded = !trimmed && limit > initialLimit && filtered.length > initialLimit;
  const isScrollable = visible.length > initialLimit;

  const statusText = trimmed
    ? filtered.length + ' matching of ' + items.length
    : visible.length < items.length
      ? 'Showing ' + visible.length + ' of ' + items.length
      : 'Showing all ' + items.length;

  return (
    <div className="lp-card" data-feature="F726" data-design-section={dataCollection}>
      <div className="lp-sh">
        <b>{title}</b>
        <span>{plural(items.length, unit)}</span>
        {hasOverflow ? (
          <span className="lp-dcount" aria-live="polite">
            {statusText}
          </span>
        ) : null}
        {!sampleParity ? (
          <>
            <span className="sp-fill" />
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={peek}
              data-peek-toggle={dataCollection}
              data-does={'Toggles live miniature ' + unit + ' peek previews on and off'}
              data-feature="F726"
              onClick={onTogglePeek}
            >
              <Icon name={peekIcon} size={13} />
              {peek ? 'Peek: On' : 'Peek: Off'}
            </button>
            {hasOverflow && remaining > 0 ? (
              <button
                type="button"
                className="sp-btn plain sm"
                data-does={'Shows all ' + filtered.length + ' ' + unit + 's'}
                data-feature="F726"
                onClick={() => setLimit(filtered.length)}
              >
                Show all {filtered.length} {unit}s
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      {hasOverflow ? (
        <div className="lp-dtools">
          <label className="lp-dfind">
            <Icon name="search" size={13} />
            <input
              type="search"
              aria-label={filterLabel}
              placeholder={'Filter ' + plural(items.length, unit) + ' by name or path…'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button
                type="button"
                className="sp-btn plain sm"
                aria-label={'Clear ' + filterLabel.toLowerCase()}
                data-does={'Clears the ' + unit + ' filter'}
                data-feature="F726"
                onClick={() => setQuery('')}
              >
                Clear
              </button>
            ) : null}
          </label>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <p className="lp-empty">No {unit}s match “{query}”.</p>
      ) : (
        <div
          className={'lp-dgrid' + (isScrollable ? ' lp-dgrid-scroll' : '')}
          role={isScrollable ? 'region' : undefined}
          aria-label={isScrollable ? listLabel : undefined}
          tabIndex={isScrollable ? 0 : undefined}
          data-design-list={dataCollection}
        >
          {visible.map(renderItem)}
        </div>
      )}

      {hasOverflow && filtered.length > 0 ? (
        <div className="lp-dfoot">
          <span className="lp-dfoot-meta" aria-live="polite">
            {trimmed
              ? 'Showing ' + plural(visible.length, 'matching ' + unit) + ' (' + items.length + ' total)'
              : remaining > 0
                ? 'Showing ' + visible.length + ' of ' + plural(items.length, unit)
                : 'Showing all ' + plural(items.length, unit)}
          </span>
          <div className="lp-dfoot-acts">
            {remaining > 0 ? (
              <>
                {remaining > DESIGN_PAGE_STEP ? (
                  <button
                    type="button"
                    className="sp-btn ghost sm"
                    data-does={'Shows ' + nextBatch + ' more ' + unit + 's in this section'}
                    data-feature="F726"
                    onClick={() => setLimit((n) => Math.min(filtered.length, n + DESIGN_PAGE_STEP))}
                  >
                    Show {nextBatch} more
                  </button>
                ) : null}
                <button
                  type="button"
                  className="sp-btn ink sm"
                  data-does={'Shows all ' + filtered.length + ' ' + unit + 's in this section'}
                  data-feature="F726"
                  onClick={() => setLimit(filtered.length)}
                >
                  Show all {filtered.length}
                </button>
              </>
            ) : null}
            {isExpanded ? (
              <button
                type="button"
                className="sp-btn plain sm"
                data-does={'Collapses the ' + unit + ' list back to the first ' + initialLimit}
                data-feature="F726"
                onClick={() => setLimit(initialLimit)}
              >
                Show fewer
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OpenDesignFramesNavButton({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="sp-btn plain sm"
      data-does="Opens Design frames where the agent draws page boards for this project"
      data-feature="F726"
      onClick={() => navigate(designPath(projectId, 'frames'))}
    >
      Open Design frames
    </button>
  );
}

function OpenDesignFramesButton({ projectId }: { projectId: string }) {
  const inRouter = useInRouterContext();
  if (inRouter) return <OpenDesignFramesNavButton projectId={projectId} />;
  return (
    <button
      type="button"
      className="sp-btn plain sm"
      data-does="Opens Design frames where the agent draws page boards for this project"
      data-feature="F726"
      onClick={() => window.location.assign(designPath(projectId, 'frames'))}
    >
      Open Design frames
    </button>
  );
}

/** 03 Design: detected design boards, HTML canvases/wireframes, tokens and visual assets. */
export function BoardsPart({
  files,
  allFiles,
  onOpenFile,
  onOpenBoard,
  rawUrl,
}: {
  files: string[];
  allFiles: string[];
  onOpenFile: (path: string) => void;
  onOpenBoard?: (path: string) => void;
  rawUrl?: (path: string) => string;
}) {
  const layout = useStageLayout();
  const sampleParity = isSampleStageFixture(layout?.view?.id);
  const resolveRawUrl = rawUrl ?? (sampleParity ? undefined : layout?.rawUrl);
  const resetKey = layout?.view?.id ?? '';
  const projectId = layout?.view?.id ?? null;
  const onLink = layout?.source.onLink;
  const isNativeUnlinked = layout?.source.kind === 'native' && !layout?.source.path;
  const [peekBoards, setPeekBoards] = useState(true);
  const [peekTokens, setPeekTokens] = useState(false);
  const [peekAssets, setPeekAssets] = useState(true);

  // Also surface root-level .dc.html boards even if keyword classifier placed them elsewhere.
  const combined = useMemo(() => {
    const set = new Set(files);
    for (const f of allFiles) {
      if (f.toLowerCase().endsWith('.dc.html')) set.add(f);
    }
    return [...set];
  }, [files, allFiles]);

  const buckets = useMemo(() => classifyDesignFiles(combined), [combined]);
  const total = combined.length;
  const [showAllTokens, setShowAllTokens] = useState(false);

  useEffect(() => {
    setShowAllTokens(false);
  }, [resetKey]);

  const visibleTokens = showAllTokens ? buckets.tokens : buckets.tokens.slice(0, TOKENS_INITIAL);
  const tokensHasOverflow = buckets.tokens.length > TOKENS_INITIAL;
  const tokenSnippets = usePeekSnippets(layout?.reader ?? null, layout?.view?.id, visibleTokens, peekTokens && !sampleParity);

  return (
    <>
      <div className="lp-shd">
        <div className="lp-shd-t">
          <div className="lp-shd-row">
            <h1>03 Design</h1>
            <Pill tone={total ? 'ok' : 'mute'} label={total ? plural(total, 'design file') : 'No design files'} />
          </div>
          <p>Detected design boards, HTML canvases, design tokens and visual assets read in place.</p>
        </div>
      </div>

      {total === 0 ? (
        <div className="lp-card">
          <p className="lp-empty">
            {isNativeUnlinked
              ? 'No design boards yet. Link a project folder that holds .dc.html boards and tokens, or draw pages in Design frames.'
              : 'No design boards, wireframes, tokens or assets were detected in this folder yet.'}
          </p>
          <div className="ap-live-actions">
            {onLink ? (
              <button
                type="button"
                className="sp-btn ink sm"
                data-does="Opens Link a folder so Spekin can read design boards from disk (S60)"
                data-feature="F726"
                onClick={onLink}
              >
                Link a folder
              </button>
            ) : null}
            {projectId ? <OpenDesignFramesButton projectId={projectId} /> : null}
          </div>
        </div>
      ) : (
        <>
          {buckets.boards.length > 0 ? (
            <DesignCollectionCard
              title="Design boards & HTML canvases"
              unit="board"
              items={buckets.boards}
              initialLimit={BOARDS_INITIAL}
              filterLabel="Filter design boards"
              listLabel="Design boards & HTML canvases list"
              resetKey={resetKey}
              dataCollection="boards"
              peek={peekBoards}
              peekIcon="frame"
              onTogglePeek={() => setPeekBoards((v) => !v)}
              sampleParity={sampleParity}
              renderItem={(b) => (
                <div key={b} className="lp-dcard" data-path={b}>
                  <BoardThumb
                    path={b}
                    src={peekBoards && resolveRawUrl ? resolveRawUrl(b) : null}
                    onOpen={() => (onOpenBoard ? onOpenBoard(b) : onOpenFile(b))}
                  />
                  <div className="lp-dcard-acts">
                    <button
                      type="button"
                      className="lp-file"
                      title={b}
                      data-does={'Opens ' + b + ' on the infinite canvas board'}
                      data-feature="F726"
                      onClick={() => (onOpenBoard ? onOpenBoard(b) : onOpenFile(b))}
                    >
                      <Icon name="grid" size={14} />
                      <span>{baseName(b)}</span>
                    </button>
                    {onOpenBoard ? (
                      <button
                        type="button"
                        className="sp-btn plain sm"
                        data-does={'Opens ' + b + ' read-only in the source viewer'}
                        data-feature="F628"
                        onClick={() => onOpenFile(b)}
                      >
                        Source
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
            />
          ) : null}

          {buckets.tokens.length > 0 ? (
            <div className="lp-card" data-feature="F726" data-design-section="tokens">
              <div className="lp-sh">
                <b>Design system &amp; tokens</b>
                <span>{plural(buckets.tokens.length, 'file')}</span>
                {tokensHasOverflow ? (
                  <span className="lp-dcount" aria-live="polite">
                    {showAllTokens
                      ? 'Showing all ' + buckets.tokens.length
                      : 'Showing ' + visibleTokens.length + ' of ' + buckets.tokens.length}
                  </span>
                ) : null}
                {!sampleParity ? (
                  <>
                    <span className="sp-fill" />
                    <button
                      type="button"
                      className="sp-btn plain sm"
                      aria-pressed={peekTokens}
                      data-peek-toggle="tokens"
                      data-does="Toggles inline peek snippets for design system and token files"
                      data-feature="F726"
                      onClick={() => setPeekTokens((v) => !v)}
                    >
                      {peekTokens ? 'Peek: On' : 'Peek: Off'}
                    </button>
                  </>
                ) : null}
              </div>
              <ul
                role="list"
                className={'lp-flist' + (showAllTokens && tokensHasOverflow ? ' lp-flist-scroll' : '')}
                tabIndex={showAllTokens && tokensHasOverflow ? 0 : undefined}
              >
                {visibleTokens.map((f) => (
                  <li key={f}>
                    <button
                      type="button"
                      className="lp-file"
                      title={f}
                      data-does={'Opens ' + f + ' read-only, from the folder itself'}
                      data-feature="F628"
                      onClick={() => onOpenFile(f)}
                    >
                      <Icon name="layers" size={14} />
                      <span>{f}</span>
                    </button>
                    {!sampleParity && peekTokens && tokenSnippets[f] ? (
                      <div style={{ fontSize: 11, color: 'var(--ink-3)', paddingLeft: 22, paddingBottom: 4 }}>
                        {tokenSnippets[f]}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {tokensHasOverflow ? (
                <div className="lp-dfoot">
                  <span className="lp-dfoot-meta" aria-live="polite">
                    {showAllTokens
                      ? 'Showing all ' + plural(buckets.tokens.length, 'file')
                      : 'Showing ' + visibleTokens.length + ' of ' + plural(buckets.tokens.length, 'file')}
                  </span>
                  <div className="lp-dfoot-acts">
                    <button
                      type="button"
                      className={showAllTokens ? 'sp-btn plain sm' : 'sp-btn ghost sm'}
                      data-does={
                        showAllTokens
                          ? 'Collapses design token files back to the first ' + TOKENS_INITIAL
                          : 'Shows all ' + buckets.tokens.length + ' design token files'
                      }
                      data-feature="F726"
                      onClick={() => setShowAllTokens((v) => !v)}
                    >
                      {showAllTokens ? 'Show fewer' : 'Show all ' + buckets.tokens.length}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {buckets.assets.length > 0 ? (
            <DesignCollectionCard
              title="Visual assets"
              unit="asset"
              items={buckets.assets}
              initialLimit={ASSETS_INITIAL}
              filterLabel="Filter visual assets"
              listLabel="Visual assets list"
              resetKey={resetKey}
              dataCollection="assets"
              peek={peekAssets}
              peekIcon="image"
              onTogglePeek={() => setPeekAssets((v) => !v)}
              sampleParity={sampleParity}
              renderItem={(f) => (
                <div key={f} className="lp-dcard" data-path={f}>
                  <AssetThumb
                    path={f}
                    src={peekAssets && resolveRawUrl ? resolveRawUrl(f) : null}
                    onOpen={() => onOpenFile(f)}
                  />
                  <button
                    type="button"
                    className="lp-file"
                    title={f}
                    data-does={'Opens ' + f + ' read-only, from the folder itself'}
                    data-feature="F628"
                    onClick={() => onOpenFile(f)}
                  >
                    <Icon name="image" size={14} />
                    <span>{baseName(f)}</span>
                  </button>
                </div>
              )}
            />
          ) : null}
        </>
      )}
    </>
  );
}

const MODULE_FEATURE: Record<string, string> = { frontend: 'F728', backend: 'F730', integration: 'F731', testing: 'F733' };

/** 04 Frontend, 05 Backend, 06 Integration, 07 Testing: S60-aligned grouped module workspace. */
export function ModulesPart({
  view,
  stageId,
  stageName,
  files,
  onOpenFile,
  onShowFiles,
}: {
  view: StageView;
  stageId: string;
  stageName: string;
  files: string[];
  onOpenFile: (path: string) => void;
  onShowFiles: (filter?: string) => void;
}) {
  const layout = useStageLayout();
  const sampleParity = isSampleStageFixture(view.id);
  const num = stageNumber(stageId);
  const groups = useMemo(() => groupByDir(files), [files]);
  const [showAllGroups, setShowAllGroups] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [peekModules, setPeekModules] = useState(false);
  // F728 Frontend, F730 Backend, F731 Integration, F733 Testing (test files): one part, the stage picks the id.
  const feature = MODULE_FEATURE[stageId] ?? 'F728';
  const onLink = layout?.source.onLink;
  const isNativeUnlinked = layout?.source.kind === 'native' && !layout?.source.path;
  const visibleGroups = showAllGroups ? groups : groups.slice(0, 12);
  const visibleModuleFiles = useMemo(
    () => visibleGroups.flatMap(([dir, list]) => (expandedDirs[dir] ? list : list.slice(0, 6))),
    [visibleGroups, expandedDirs],
  );
  const snippets = usePeekSnippets(layout?.reader ?? null, view.id, visibleModuleFiles, peekModules && !sampleParity);

  return (
    <>
      <div className="lp-shd">
        <div className="lp-shd-t">
          <div className="lp-shd-row">
            <h1>
              {num} {stageName}
            </h1>
            <Pill tone={files.length ? 'ok' : 'mute'} label={plural(files.length, 'file')} />
          </div>
          <p>Grouped modules and entrypoints read in place from the project files.</p>
        </div>
        {groups.length > 0 && !sampleParity ? (
          <div className="lp-shd-acts" style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={peekModules}
              data-peek-toggle="modules"
              data-does={'Toggles inline peek code snippets for ' + stageName + ' files'}
              data-feature={feature}
              onClick={() => setPeekModules((v) => !v)}
            >
              {peekModules ? 'Peek: On' : 'Peek: Off'}
            </button>
            {groups.length > 12 ? (
              <button
                type="button"
                className="sp-btn ghost sm"
                data-does={showAllGroups ? 'Collapses folders back to the first 12' : 'Shows all ' + groups.length + ' folders inline'}
                data-feature="F628"
                onClick={() => setShowAllGroups((v) => !v)}
              >
                {showAllGroups ? 'Show fewer' : 'Show all ' + groups.length + ' folders'}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {groups.length > 0 ? (
        <div className="lp-mgrid" data-feature={feature}>
          {visibleGroups.map(([dir, list]) => {
            const dirOpen = Boolean(expandedDirs[dir]);
            const shown = dirOpen ? list : list.slice(0, 6);
            return (
              <div key={dir} className="lp-mcard">
                <div className="lp-sh">
                  <b>{dir}</b>
                  <span>{plural(list.length, 'file')}</span>
                </div>
                <ul role="list" className="lp-flist">
                  {shown.map((f) => (
                    <li key={f}>
                      <button
                        type="button"
                        className="lp-file"
                        data-does={'Opens ' + f + ' read-only, from the folder itself'}
                        data-feature="F628"
                        onClick={() => onOpenFile(f)}
                      >
                        <Icon name="doc" size={14} />
                        <span>{baseName(f)}</span>
                      </button>
                      {!sampleParity && peekModules && snippets[f] ? (
                        <div style={{ fontSize: 11, color: 'var(--ink-3)', paddingLeft: 22, paddingBottom: 4 }}>{snippets[f]}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {list.length > 6 ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="sp-btn plain sm"
                      data-does={dirOpen ? 'Collapses ' + dir + ' to 6 files' : 'Shows all ' + list.length + ' files in ' + dir + ' inline'}
                      data-feature="F628"
                      onClick={() => setExpandedDirs((prev) => ({ ...prev, [dir]: !dirOpen }))}
                    >
                      {dirOpen ? 'Show fewer' : 'Show all ' + list.length + ' files'}
                    </button>
                    <button
                      type="button"
                      className="sp-btn plain sm"
                      data-does={'Filters the Files tab to ' + dir}
                      data-feature="F628"
                      onClick={() => onShowFiles(dir === '(root)' ? '' : dir)}
                    >
                      In Files
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="lp-card">
          <p className="lp-empty">
            {isNativeUnlinked
              ? 'No ' + stageName + ' files yet. Link a project folder so Spekin can group modules from disk, or open Files once a folder is linked.'
              : 'No ' + stageName + ' files detected in this folder yet.'}
          </p>
          <div className="ap-live-actions">
            {onLink ? (
              <button
                type="button"
                className="sp-btn ink sm"
                data-does={'Opens Link a folder so Spekin can read ' + stageName + ' modules from disk'}
                data-feature={feature}
                onClick={onLink}
              >
                Link a folder
              </button>
            ) : null}
            <button
              type="button"
              className="sp-btn plain sm"
              data-does={'Opens the searchable Files tab for ' + stageName}
              data-feature="F628"
              onClick={() => onShowFiles()}
            >
              Open Files
            </button>
          </div>
        </div>
      )}

      {groups.length > 12 ? (
        <button
          type="button"
          className="sp-btn plain sm"
          data-does={'Opens the searchable Files tab for all ' + files.length + ' files in ' + stageName}
          data-feature="F628"
          onClick={() => onShowFiles()}
        >
          Browse all {groups.length} folders in Files tab
        </button>
      ) : null}

    </>
  );
}

const MAX_MD_PREVIEWS = 12;

function useMarkdownPreviews(source: StageReader | null | undefined, projectId: string, mdPaths: readonly string[]) {
  const [cache, setCache] = useState<Record<string, { content: string | null; loading: boolean }>>({});
  const requestedRef = useRef<Set<string>>(new Set());
  const targetPaths = useMemo(() => mdPaths.slice(0, MAX_MD_PREVIEWS), [mdPaths]);
  const targetKey = targetPaths.join('\0');

  useEffect(() => {
    if (!source || !targetPaths.length) return;
    let live = true;
    const pending: string[] = [];
    for (const p of targetPaths) {
      const k = projectId + ':' + p;
      if (!requestedRef.current.has(k)) {
        requestedRef.current.add(k);
        pending.push(p);
      }
    }
    if (!pending.length) return;
    setCache((prev) => {
      const next = { ...prev };
      for (const p of pending) {
        next[projectId + ':' + p] = { content: null, loading: true };
      }
      return next;
    });
    for (const p of pending) {
      const k = projectId + ':' + p;
      source.content(projectId, p).then(
        (data) => {
          if (!live) return;
          setCache((prev) => ({
            ...prev,
            [k]: { content: data && !data.binary ? data.content : null, loading: false },
          }));
        },
        () => {
          if (!live) return;
          setCache((prev) => ({
            ...prev,
            [k]: { content: null, loading: false },
          }));
        },
      );
    }
    return () => {
      live = false;
    };
  }, [source, projectId, targetKey]);

  return cache;
}

/** Clausarium-style subfolder Explorer (cl-fz): scope pills (All + stages), breadcrumb /,
 *  collapsible subfolder tree, Refresh, Find/search box, type-aware previews, and N folders · M files counts. */
export function FilesExplorer({
  view,
  stageId,
  initialFolder = '',
  selectedFile,
  busy = false,
  onRefresh,
  onOpenFile,
  source,
  rawUrl,
  onOpenBoard,
}: {
  view: StageView;
  stageId: string;
  initialFolder?: string;
  selectedFile: string | null;
  busy?: boolean;
  onRefresh: () => void;
  onOpenFile: (path: string) => void;
  source?: StageReader;
  rawUrl?: (path: string) => string;
  onOpenBoard?: (path: string) => void;
}) {
  const layout = useStageLayout();
  const resolveSource = source ?? layout?.reader;
  const resolveRawUrl = rawUrl ?? layout?.rawUrl;
  const resolveOpenBoard = onOpenBoard ?? layout?.openBoard;
  const [scope, setScope] = useState<string>(stageId);
  const [viewMode, setViewMode] = useState<'explorer' | 'find'>('explorer');
  const [activeFolder, setActiveFolder] = useState<string>(initialFolder);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']));

  useEffect(() => {
    setScope(stageId);
    setActiveFolder(initialFolder);
    setQuery('');
    const init = new Set<string>(['']);
    if (initialFolder) {
      const parts = initialFolder.split('/');
      for (let i = 1; i <= parts.length; i += 1) init.add(parts.slice(0, i).join('/'));
    }
    setExpanded(init);
  }, [stageId, initialFolder, view.id]);

  const scopeFiles = useMemo(() => {
    if (scope === 'all') {
      const seen = new Set<string>();
      for (const s of view.stages) {
        for (const f of cleanFiles(s.files)) seen.add(f);
      }
      return [...seen].sort();
    }
    const found = view.stages.find((s) => s.id === scope);
    return found ? cleanFiles(found.files) : [];
  }, [view, scope]);

  const scopeLabel =
    scope === 'all' ? 'All (Project Root)' : (STAGES_META.find(([, id]) => id === scope)?.[2] ?? scope);

  const tree = useMemo(() => buildFolderTree(scopeFiles, scopeLabel), [scopeFiles, scopeLabel]);
  const allFolders = useMemo(() => collectFolderPaths(tree, false), [tree]);
  const activeNode = useMemo(() => findFolderNode(tree, activeFolder), [tree, activeFolder]);

  const allCollapsed = expanded.size <= 1;
  const toggleExpandAll = () => {
    if (allCollapsed) setExpanded(new Set(['', ...allFolders]));
    else setExpanded(new Set(['']));
  };

  const toggleNode = (dirPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const selectFolder = (dirPath: string) => {
    setActiveFolder(dirPath);
    setViewMode('explorer');
    if (dirPath) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.add('');
        const parts = dirPath.split('/');
        for (let i = 1; i <= parts.length; i += 1) next.add(parts.slice(0, i).join('/'));
        return next;
      });
    }
  };

  const q = query.trim().toLowerCase();
  const findResults = useMemo(() => {
    if (!q) return scopeFiles.slice(0, 120);
    return scopeFiles.filter((f) => f.toLowerCase().includes(q)).slice(0, 120);
  }, [scopeFiles, q]);

  const visibleDirs = useMemo(() => {
    if (!q) return activeNode.dirs;
    return activeNode.dirs.filter((d) => d.name.toLowerCase().includes(q) || d.path.toLowerCase().includes(q));
  }, [activeNode, q]);

  const visibleFiles = useMemo(() => {
    if (!q) return activeNode.files;
    return activeNode.files.filter((f) => baseName(f).toLowerCase().includes(q) || f.toLowerCase().includes(q));
  }, [activeNode, q]);

  const displayedFiles = viewMode === 'find' ? findResults : visibleFiles;
  const visibleMdFiles = useMemo(() => displayedFiles.filter(isMarkdown), [displayedFiles]);
  const mdCache = useMarkdownPreviews(resolveSource, view.id, visibleMdFiles);

  const renderFileItem = (f: string, label: string) => {
    const isMd = isMarkdown(f);
    const isImg = isImageFile(f);
    const isHtml = isHtmlPreviewFile(f);
    const isRich = isMd || isImg || isHtml;
    const isSelected = f === selectedFile;

    if (!isRich) {
      return (
        <li key={f}>
          <button
            type="button"
            className={'lp-file' + (isSelected ? ' on' : '')}
            aria-current={isSelected}
            data-does={'Opens ' + f + ' read-only, from the folder itself'}
            data-feature="F715"
            onClick={() => onOpenFile(f)}
          >
            <Icon name="doc" size={14} />
            <span>{label}</span>
          </button>
        </li>
      );
    }

    if (isMd) {
      const entry = mdCache[view.id + ':' + f];
      return (
        <li key={f} className="lp-fz-row lp-fz-row-md" data-preview-type="markdown">
          <div className="lp-fz-row-bar">
            <button
              type="button"
              className={'lp-file' + (isSelected ? ' on' : '')}
              aria-current={isSelected}
              data-does={'Opens ' + f + ' read-only, from the folder itself'}
              data-feature="F715"
              onClick={() => onOpenFile(f)}
            >
              <Icon name="doc" size={14} />
              <span>{label}</span>
            </button>
            <button
              type="button"
              className="sp-btn plain sm"
              data-does={'Opens ' + f + ' read-only in the source viewer'}
              data-feature="F716"
              onClick={() => onOpenFile(f)}
            >
              Source
            </button>
          </div>
          <Thumb
            mode="markdown-snippet"
            path={f}
            markdown={entry?.content ?? null}
            loading={entry?.loading ?? false}
            className="lp-fz-md-thumb"
            does={'Opens ' + f + ' read-only, from the folder itself'}
            feature="F715"
            onOpen={() => onOpenFile(f)}
          />
        </li>
      );
    }

    const thumbMode = isHtml ? 'iframe-preview' : 'image';
    const openPreview = () => (isHtml && resolveOpenBoard ? resolveOpenBoard(f) : onOpenFile(f));
    return (
      <li key={f} className="lp-fz-row lp-fz-row-media" data-preview-type={isHtml ? 'html' : 'image'}>
        <Thumb
          mode={thumbMode}
          path={f}
          src={resolveRawUrl ? resolveRawUrl(f) : null}
          className="lp-fz-thumb"
          does={isHtml && resolveOpenBoard ? 'Opens ' + f + ' on the infinite canvas board' : 'Opens ' + f + ' read-only, from the folder itself'}
          feature="F715"
          onOpen={openPreview}
        />
        <div className="lp-fz-row-meta">
          <button
            type="button"
            className={'lp-file' + (isSelected ? ' on' : '')}
            aria-current={isSelected}
            data-does={'Opens ' + f + ' read-only, from the folder itself'}
            data-feature="F715"
            onClick={() => onOpenFile(f)}
          >
            <Icon name={isHtml ? 'grid' : 'image'} size={14} />
            <span>{label}</span>
          </button>
          <button
            type="button"
            className="sp-btn plain sm"
            data-does={'Opens ' + f + ' read-only in the source viewer'}
            data-feature="F716"
            onClick={() => onOpenFile(f)}
          >
            Source
          </button>
        </div>
      </li>
    );
  };

  const crumbs = activeNode.path ? activeNode.path.split('/') : [];

  const renderTree = (node: FolderNode, depth: number): React.ReactNode => {
    const isOpen = expanded.has(node.path);
    const isOn = activeNode.path === node.path;
    const hasKids = node.dirs.length > 0;
    return (
      <div key={node.path || '__root'}>
        <button
          type="button"
          className={'lp-fz-node' + (isOn ? ' is-on' : '')}
          style={{ paddingLeft: depth * 14 + 6 }}
          aria-current={isOn ? 'true' : undefined}
          data-fz-node={node.path || '/'}
          data-does={'Opens folder ' + (node.path || '/')}
          data-feature="F715"
          onClick={() => {
            selectFolder(node.path);
            if (hasKids && isOn) toggleNode(node.path);
          }}
        >
          <span
            className={'lp-fz-box' + (hasKids ? '' : ' empty')}
            onClick={(e) => {
              if (!hasKids) return;
              e.stopPropagation();
              toggleNode(node.path);
            }}
          >
            {hasKids ? (isOpen ? '−' : '+') : ''}
          </span>
          <Icon name="layers" size={13} />
          <span className="lp-fz-nname">{node.name}</span>
          <span className="lp-fz-ncnt">{node.totalFiles}</span>
        </button>
        {isOpen ? node.dirs.map((child) => renderTree(child, depth + 1)) : null}
      </div>
    );
  };

  return (
    <section className="lp-fz" data-testid="linked-folder-explorer" aria-label="Project folders and files" data-feature="F715">
      <div className="lp-fz-ctx">
        <span className="lp-fz-lbl">Scope:</span>
        <button
          type="button"
          className="lp-fz-scope"
          aria-pressed={scope === 'all'}
          data-does="Shows all folders and files from the project root"
          data-feature="F715"
          onClick={() => {
            setScope('all');
            setActiveFolder('');
          }}
        >
          All (Project Root)
        </button>
        {STAGES_META.map(([, id, name]) => (
          <button
            key={id}
            type="button"
            className="lp-fz-scope"
            aria-pressed={scope === id}
            data-does={'Filters the folder explorer to ' + name}
            data-feature="F715"
            onClick={() => {
              setScope(id);
              setActiveFolder('');
            }}
          >
            {name}
          </button>
        ))}
        <div className="lp-fz-crumb" aria-label="Folder breadcrumb">
          <button
            type="button"
            data-does="Jumps to the root of the selected scope"
            data-feature="F715"
            onClick={() => selectFolder('')}
          >
            /
          </button>
          {crumbs.map((seg, i) => {
            const target = crumbs.slice(0, i + 1).join('/');
            return (
              <span key={target} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <span>/</span>
                <button
                  type="button"
                  data-does={'Opens folder /' + target}
                  data-feature="F715"
                  onClick={() => selectFolder(target)}
                >
                  {seg}
                </button>
              </span>
            );
          })}
        </div>
        <button
          type="button"
          className="sp-btn ghost sm"
          disabled={busy}
          data-does="Reads the project files again"
          data-feature="F715"
          onClick={onRefresh}
        >
          <Icon name="history" size={13} />
          Refresh
        </button>
      </div>

      <div className="lp-fz-views" role="tablist" aria-label="Explorer views">
        <button
          type="button"
          role="tab"
          className="lp-fz-vtab"
          aria-selected={viewMode === 'explorer'}
          data-does="Shows the collapsible subfolder tree and folder contents"
          data-feature="F715"
          onClick={() => setViewMode('explorer')}
        >
          Explorer
        </button>
        <button
          type="button"
          role="tab"
          className="lp-fz-vtab"
          aria-selected={viewMode === 'find'}
          data-does="Searches across all files in the selected scope"
          data-feature="F715"
          onClick={() => setViewMode('find')}
        >
          Find Files ({scopeFiles.length})
        </button>
        <span className="lp-fz-counts">
          {plural(allFolders.length, 'folder')} · {plural(scopeFiles.length, 'file')}
        </span>
      </div>

      <div className="lp-fz-split">
        <div className="lp-fz-tree-pane" aria-label="Folder tree">
          <div className="lp-fz-pbar">
            <b>Folders</b>
            <span className="sp-fill" />
            <button
              type="button"
              className="sp-btn plain sm"
              data-does={allCollapsed ? 'Expands all subfolders in the tree' : 'Collapses all subfolders in the tree'}
              data-feature="F715"
              onClick={toggleExpandAll}
            >
              {allCollapsed ? 'Expand' : 'Collapse'}
            </button>
          </div>
          <div className="lp-fz-tree">{renderTree(tree, 0)}</div>
        </div>

        <div className="lp-fz-detail" aria-label="Folder contents">
          <label className="lp-fz-find">
            <Icon name="search" size={14} />
            <input
              type="search"
              aria-label={'Find files in ' + scopeLabel}
              placeholder={
                viewMode === 'find'
                  ? 'Find across ' + plural(scopeFiles.length, 'file') + ' in ' + scopeLabel + '…'
                  : 'Filter ' + (activeNode.path ? '/' + activeNode.path : '/') + '…'
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="lp-fz-list">
            {viewMode === 'find' ? (
              findResults.length === 0 ? (
                <p className="lp-empty">No files match “{query}”.</p>
              ) : (
                <ul role="list" className="lp-flist">
                  {findResults.map((f) => renderFileItem(f, f))}
                </ul>
              )
            ) : visibleDirs.length === 0 && visibleFiles.length === 0 ? (
              <p className="lp-empty">{q ? 'Nothing matches “' + query + '” in this folder.' : 'No files directly in this folder.'}</p>
            ) : (
              <ul role="list" className="lp-flist">
                {visibleDirs.map((d) => (
                  <li key={'dir:' + d.path}>
                    <button
                      type="button"
                      className="lp-file"
                      data-does={'Opens subfolder /' + d.path}
                      data-feature="F715"
                      onClick={() => selectFolder(d.path)}
                    >
                      <Icon name="layers" size={14} />
                      <span>{d.name}/</span>
                      <span className="sp-fill" />
                      <span className="lp-fz-ncnt">{plural(d.totalFiles, 'file')}</span>
                    </button>
                  </li>
                ))}
                {visibleFiles.map((f) => renderFileItem(f, baseName(f)))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="lp-fz-footer">
        <span className="lp-fz-dot" aria-hidden="true" />
        <span>/{activeNode.path}</span>
        <span className="sp-fill" />
        <span>
          {plural(allFolders.length, 'folder')} · {plural(scopeFiles.length, 'file')}
        </span>
      </div>
    </section>
  );
}

/** Read-only file viewer (F631) supporting both rendered Markdown and numbered code lines. */
export function DocViewer({
  filePath,
  file,
  onClose,
}: {
  filePath: string;
  file: FileContentView | null;
  onClose: () => void;
}) {
  const layout = useStageLayout();
  const imageSrc = layout?.rawUrl && isImageAsset(filePath) ? layout.rawUrl(filePath) : null;
  const md = isMarkdown(filePath);
  const [asMarkdown, setAsMarkdown] = useState(md);
  useEffect(() => {
    setAsMarkdown(isMarkdown(filePath));
  }, [filePath]);

  const lines = file && !file.binary ? file.content.replace(/\n$/, '').split('\n') : [];

  return (
    <div className="lp-view" data-feature="F716">
      <div className="lp-sh">
        <b>{filePath}</b>
        <span>
          {imageSrc
            ? 'read-only · visual asset preview · from the folder'
            : !file
              ? 'reading…'
              : file.binary
                ? 'read-only · binary file, not shown'
                : 'read-only · ' + (file.truncated ? 'first 256 KB' : plural(lines.length, 'line')) + ' · from the folder'}
        </span>
        <span className="sp-fill" />
        {md && file && !file.binary ? (
          <button
            type="button"
            className="sp-btn ghost sm"
            aria-pressed={asMarkdown}
            data-does="Switches between rendered Markdown and numbered source lines"
            data-feature="F716"
            onClick={() => setAsMarkdown((v) => !v)}
          >
            {asMarkdown ? 'Source' : 'Rendered'}
          </button>
        ) : null}
        <button
          type="button"
          className="sp-ibtn sm"
          aria-label={'Close ' + filePath}
          data-does="Closes the file; the stage view stays"
          data-feature="F716"
          onClick={onClose}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
      {imageSrc ? (
        <div className="sp-doc" style={{ display: 'flex', justifyContent: 'center', padding: 16 }}>
          <img src={imageSrc} alt={filePath} style={{ maxWidth: '100%', height: 'auto', display: 'block' }} />
        </div>
      ) : file && !file.binary ? (
        asMarkdown ? (
          <div className="sp-doc">
            <Markdown text={file.content} />
          </div>
        ) : (
          <pre className="lp-code">
            {lines.map((l, i) => (
              <span key={i}>
                <em>{i + 1}</em>
                {l || ' '}
              </span>
            ))}
          </pre>
        )
      ) : null}
    </div>
  );
}

/** Collect all cleaned files across all stages of a linked project. */
export function allStageFiles(view: StageView): string[] {
  return view.stages.flatMap((s) => cleanFiles(s.files));
}
