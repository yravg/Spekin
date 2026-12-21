// Item 91 shared stage body (boards S65-S72): About this stage (F720) in the chat column, the work area
// with its stage tabs + Files (F715) + document viewer (F716), and one Readiness inspector (F718) with the
// Tasks card (F719). Every project type renders these; only the data differs.
import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { IconBtn } from '../ui/Button';
import { DocViewer, FilesExplorer, TasksCard } from './StageParts';
import { useStageLayout } from './StageLayout';
import { SOURCE_BADGE, SOURCE_STATUS, taskCount } from './stage-data';
import { useStageDocFor } from './useStageDoc';

export interface StageTab {
  id: string;
  label: string;
  icon: IconName;
  feature: string;
  count?: number;
}

/** F720 About this stage: the stage's own words, editable where the project keeps them. */
export function AboutStage({
  name,
  summary,
  empty,
  onSave,
  busy,
}: {
  name: string;
  summary: string;
  /** Shown when nothing is written yet. */
  empty?: string;
  onSave?: (text: string) => Promise<void> | void;
  busy?: boolean;
}) {
  const [writing, setWriting] = useState<string | null>(null);
  return (
    <div className="spk-about" data-feature="F720">
      <div className="lp-rhead">
        <b>About {name}</b>
        <span>{onSave ? 'your words' : 'this stage'}</span>
      </div>
      <div className="lp-rbox">
        {writing !== null && onSave ? (
          <>
            <textarea className="ap-live-idea" aria-label={'About ' + name} rows={4} value={writing} autoFocus onChange={(e) => setWriting(e.target.value)} />
            <div className="lp-racts">
              <button type="button" className="sp-btn plain sm" data-does="Closes the text box; nothing changes" data-feature="F720" onClick={() => setWriting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="sp-btn ink sm"
                data-does="Keeps these words with the project; the files stay as they are"
                data-feature="F720"
                disabled={busy}
                onClick={() => void Promise.resolve(onSave(writing.trim())).then(() => setWriting(null))}
              >
                Save
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{summary || empty || 'Nothing written yet. Say what ' + name + ' holds; the files stay as they are.'}</p>
            {onSave ? (
              <div className="lp-racts">
                <button
                  type="button"
                  className="sp-btn sm"
                  data-does="Opens a text box for the stage summary; only the record changes, never the files"
                  data-feature="F720"
                  onClick={() => setWriting(summary)}
                >
                  {summary ? 'Edit the summary' : 'Write a summary'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/** F720 for a chat column that has no words of its own: the stage's summary from the layout, read-only. */
export function StageAbout() {
  const layout = useStageLayout();
  if (!layout) return null;
  const stageFiles = layout.view?.stages.find((st) => st.id === layout.stage)?.files ?? [];
  const empty =
    stageFiles.length > 0
      ? 'No summary yet for ' +
        layout.stageName +
        '. ' +
        stageFiles.length +
        (stageFiles.length === 1 ? ' stage file is' : ' stage files are') +
        ' listed below.'
      : 'Nothing written yet for ' + layout.stageName + '. The chat and the files of this stage are below.';
  return <AboutStage name={layout.stageName} summary={layout.view?.stages.find((st) => st.id === layout.stage)?.summary ?? ''} empty={empty} />;
}

/** F718 one Readiness inspector for every project: the stage checklist, stage files, task progress, branch, uncommitted, then F719. */
export function ReadinessInspector({ checklist, pill }: { checklist?: ReactNode; pill?: [string, string] }) {
  const layout = useStageLayout();
  const [tab, setTab] = useState<'Overview' | 'Files'>('Overview');
  if (!layout) return null;
  const { view, stage, stageName } = layout;
  const files = view?.stages.find((s) => s.id === stage)?.files ?? [];
  const { done, total } = view ? taskCount(view) : { done: 0, total: 0 };
  const git = view?.git ?? null;
  return (
    <aside className="sp-insp spk-ready" aria-label="Inspector" data-feature="F718">
      <div className="sp-ih">
        <div className="a">
          <b>{stageName} readiness</b>
          {pill ? <Pill tone={pill[0] as 'ok'} label={pill[1]} /> : null}
          <span className="sp-fill" />
        </div>
        <div className="s">{SOURCE_BADGE[layout.kind]} · derived from stage files, tasks and git</div>
      </div>
      <div className="sp-itabs" role="tablist">
        {(['Overview', 'Files'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            data-does={'Shows ' + t.toLowerCase() + ' for ' + stageName}
            data-feature="F718"
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="sp-ib">
        {tab === 'Overview' ? (
          <>
            {checklist}
            <div className="lp-insp-list">
              <div className="lp-insp-stat">
                <span>Stage files</span>
                <b>{files.length}</b>
              </div>
              <div className="lp-insp-stat">
                <span>Task progress</span>
                <b>{total ? done + ' / ' + total + ' done' : 'None'}</b>
              </div>
              <div className="lp-insp-stat">
                <span>Branch</span>
                <b>{git ? git.branch : layout.source.branch}</b>
              </div>
              <div className="lp-insp-stat">
                <span>Uncommitted</span>
                <b>{git ? git.dirty + (git.dirty === 1 ? ' file' : ' files') : '–'}</b>
              </div>
            </div>
            {view ? <TasksCard view={view} /> : null}
          </>
        ) : files.length ? (
          <ul role="list" className="lp-flist">
            {files.slice(0, 15).map((f) => (
              <li key={f}>
                <button type="button" className="lp-file" data-does={'Opens ' + f + ' read-only'} data-feature="F716" onClick={() => layout.openFile(f)}>
                  <Icon name="doc" size={13} />
                  <span>{f}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="lp-empty">
              {layout.source.kind === 'native' && !layout.source.path
                ? 'No files in ' + stageName + ' yet. Link a folder to read them from disk.'
                : 'No files in ' + stageName + '.'}
            </p>
            {layout.source.onLink ? (
              <button
                type="button"
                className="sp-btn ink sm"
                data-does="Opens Link a folder so Spekin can list stage files from disk"
                data-feature="F718"
                onClick={layout.source.onLink}
              >
                Link a folder
              </button>
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}

/**
 * The centre of a stage screen: stage tabs, the Files tab (F715), extra tabs (e.g. Organise), the viewer
 * tab (F716) when a file is open, then the work and the Readiness inspector.
 */
export function StageMain({
  label,
  tabs,
  active,
  onTab,
  file,
  folder,
  onCloseFile,
  extraTabs,
  right,
  banner,
  inspector = true,
  checklist,
  pill,
  replaceWork,
  children,
}: {
  label: string;
  tabs: StageTab[];
  /** A stage tab id, or 'files'. */
  active: string;
  onTab: (id: string) => void;
  file: string | null;
  folder?: string;
  onCloseFile: () => void;
  extraTabs?: ReactNode;
  right?: ReactNode;
  banner?: ReactNode;
  inspector?: boolean;
  checklist?: ReactNode;
  pill?: [string, string];
  /** A work area that replaces the work and the inspector (e.g. the Organise tab, S64). */
  replaceWork?: ReactNode;
  children: ReactNode;
}) {
  const layout = useStageLayout();
  const view = layout?.view ?? null;
  const files = view?.stages.find((s) => s.id === layout?.stage)?.files ?? [];
  const doc = useStageDocFor(file);
  const showFiles = !file && active === 'files';
  return (
    <section className="sp-main spk-stage-main" aria-label={label}>
      <div className="sp-tabs" role="tablist" aria-label="Stage views" data-feature="F104">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="sp-tab"
            aria-selected={!file && !replaceWork && active === t.id}
            data-does={'Shows ' + t.label + ' for this stage'}
            data-feature={t.feature}
            onClick={() => onTab(t.id)}
          >
            <Icon name={t.icon} size={14} />
            {t.label}
            {t.count === undefined ? null : <span className="lp-tab-n">{t.count}</span>}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          className="sp-tab spk-files-tab"
          aria-selected={showFiles && !replaceWork}
          data-does="Shows the project files: folders first, then the files of the folder picked; a file opens in the document viewer"
          data-feature="F715"
          onClick={() => onTab('files')}
        >
          <Icon name="layers" size={14} />
          Files
          <span className="lp-tab-n">{files.length}</span>
        </button>
        {extraTabs}
        {file ? (
          <button type="button" role="tab" className="sp-tab" aria-selected="true" data-does={'Viewing ' + file + ' read-only'} data-feature="F716">
            <Icon name="doc" size={14} />
            {file}
          </button>
        ) : null}
        <span className="sp-fill" />
        {right}
      </div>
      <div className="sp-work">
        {replaceWork ?? (
          <>
            <div className="lp-work spk-work">
              {banner}
              {file ? (
                <DocViewer filePath={file} file={doc} onClose={onCloseFile} />
              ) : showFiles && view ? (
                <FilesExplorer
                  view={view}
                  stageId={layout?.stage ?? 'planning'}
                  initialFolder={folder ?? ''}
                  selectedFile={file}
                  busy={layout?.source.busy ?? false}
                  onRefresh={layout?.source.onRefresh ?? (() => undefined)}
                  onOpenFile={(f) => layout?.openFile(f)}
                />
              ) : showFiles ? (
                <div className="lp-card">
                  <p className="lp-empty">
                    {layout?.source.kind === 'native' && !layout.source.path
                      ? 'No files yet. Link a project folder so Spekin can list them here.'
                      : 'No files yet.'}
                  </p>
                  {layout?.source.onLink ? (
                    <div className="ap-live-actions">
                      <button
                        type="button"
                        className="sp-btn ink sm"
                        data-does="Opens Link a folder so Spekin can list project files from disk"
                        data-feature="F715"
                        onClick={layout.source.onLink}
                      >
                        Link a folder
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                children
              )}
            </div>
            {inspector ? <ReadinessInspector checklist={checklist} pill={pill} /> : null}
          </>
        )}
      </div>
      {layout ? (
        <div className="spk-status" role="status" data-feature="F721">
          <span className={'dot ' + (layout.kind === 'linked' ? 'ok' : layout.kind === 'native' ? 'acc' : 'mute')} />
          {SOURCE_STATUS[layout.kind]}
        </div>
      ) : null}
    </section>
  );
}

/** The tab row's Open an artifact menu (F104), kept from the S35 stage screen: e.g. Release readiness, a ticket. */
export function OpenArtifactMenu({ items }: { items: { icon: IconName; name: string; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="ap-open-wrap"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <IconBtn icon="plus" label="Open an artifact" does="Opens another artifact of this project in a new tab" sm feature="F104" onClick={() => setOpen((v) => !v)} />
      {open ? (
        <div className="ap-menu" role="menu" aria-label="Artifacts">
          {items.map((item) => (
            <button
              key={item.name}
              type="button"
              role="menuitem"
              className="ap-menu-it"
              data-does={'Shows ' + item.name + ' in the work area'}
              data-feature="F104"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              <Icon name={item.icon} size={14} />
              {item.name}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

/** The left column of a stage screen without its own chat (linked folder): About, context, extras. */
export function StageColumn({ children }: { children: ReactNode }) {
  return (
    <aside className="lp-rail spk-col" aria-label="Stage column">
      {children}
    </aside>
  );
}
