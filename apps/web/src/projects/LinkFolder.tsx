import { useEffect, useRef, useState } from 'react';
import type { NameCandidate } from '@spekin/contracts';
import { folderName, type LinkedFolder, type LinkedFolders, type LinkOutcome, type PickerState } from '../data/links';
import { Pill } from '../ui/Pill';
import { IntakeBtn, IntakeIconBtn, ProjectThumb, TXT } from './ProjectsHome';

const STAGE_NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** The page was opened on the computer that runs Spekin, where the folder dialog will show. */
const onThisComputer = () => ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(window.location.hostname);

// Link an existing folder in place: the panel as drawn in docs/design/wireframes/link-existing-folder.html
// (owner approved, 12 Dec 2026). The wireframe's blue notes are not product text. States: 2 empty, 3 typed,
// 4 linking, 5 folder not found, 6 already linked, 7 linked without git, 8 no data folder, 9 linked.

function Message({ outcome }: { outcome: LinkOutcome }) {
  switch (outcome.at) {
    case 'notfound':
      return (
        <div className="sp-banner bad ap-link-msg" role="alert" data-link-state="notfound">
          <p>
            <b>Folder not found.</b> <code>{outcome.path}</code> is not a folder on this computer. Check the path and try again.
          </p>
        </div>
      );
    case 'taken':
      return (
        <div className="sp-banner bad ap-link-msg" role="alert" data-link-state="taken">
          <p>
            <b>Already linked.</b> The name <code>{outcome.id}</code> already links to <code>{outcome.existing}</code>. Open that link, or Relink it to
            this folder.
          </p>
        </div>
      );
    case 'nodata':
      return (
        <div className="sp-banner bad ap-link-msg" role="alert" data-link-state="nodata">
          <p>
            <b>Linking is off.</b> Spekin has no data folder (SPEKIN_DATA). Start it with npm run app.
          </p>
        </div>
      );
    case 'failed':
      return (
        <div className="sp-banner bad ap-link-msg" role="alert" data-link-state="failed">
          <p>
            <b>The folder was not linked.</b> {outcome.detail}
          </p>
        </div>
      );
    case 'linked':
      return outcome.isRepo ? (
        <div className="sp-banner ap-link-msg ok" role="status" data-link-state="done">
          <p>
            <b>Linked.</b> {outcome.folder.name}: {outcome.files} files sorted into the eight stages, {outcome.taskLists}{' '}
            {outcome.taskLists === 1 ? 'task list' : 'task lists'}, hosting: {outcome.hosting}.
          </p>
        </div>
      ) : (
        <div className="sp-banner warn ap-link-msg" role="status" data-link-state="nogit">
          <p>
            <b>Linked, without git.</b> This folder is not a git repository, so Releases, Commit and Push stay off. Everything else works.
          </p>
        </div>
      );
  }
}

export function LinkFolderDialog(props: { links: LinkedFolders; onClose: () => void; onLinked: () => void; onOpen: (id: string) => void }) {
  const { links, onClose, onLinked, onOpen } = props;
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [linking, setLinking] = useState(false);
  const [outcome, setOutcome] = useState<LinkOutcome | null>(null);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [names, setNames] = useState<NameCandidate[]>([]);
  // A name the person typed or chose is theirs: a later suggestion never overwrites it.
  const [nameTouched, setNameTouched] = useState(false);
  const pathBox = useRef<HTMLInputElement>(null);
  useEffect(() => pathBox.current?.focus(), []);
  useEffect(() => {
    let live = true;
    void links.picker().then((p) => live && setPicker(p));
    return () => {
      live = false;
    };
  }, [links]);
  // Suggest names once the path stops changing (owner, 12 Dec 2026): package.json, Cargo.toml, git remote, folder.
  useEffect(() => {
    let live = true;
    const at = path.trim();
    if (!at) {
      setNames([]);
      return;
    }
    const wait = setTimeout(() => {
      void links.suggest(at).then((found) => {
        if (!live) return;
        setNames(found);
        if (!nameTouched && found[0]) setName(found[0].name);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [links, path, nameTouched]);

  async function choose() {
    if (picking) return;
    setPicking(true);
    setPickError(null);
    try {
      const chosen = await links.pick();
      if (chosen) {
        setPath(chosen);
        setOutcome(null);
      }
    } catch (error) {
      setPickError(error instanceof Error ? error.message : String(error));
    } finally {
      setPicking(false);
    }
  }

  const linked = outcome?.at === 'linked' ? outcome : null;
  async function link() {
    if (linked) {
      onOpen(linked.folder.id);
      return;
    }
    if (!path.trim() || linking) return;
    setLinking(true);
    setOutcome(null);
    const result = await links.link(path, name);
    setLinking(false);
    setOutcome(result);
    if (result.at === 'linked') onLinked();
  }
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    if (linked) setOutcome(null);
  };

  return (
    <>
      <div className="int-scrim" onClick={onClose} />
      <div className="int-mod ap-link-mod" role="dialog" aria-label="Link a folder" data-link-dialog="">
        <div className="int-mh">
          <b>Link a folder</b>
          <span className="sp-fill" />
          <IntakeIconBtn icon="x" label="Close" does="Closes the dialog without linking anything" feature="LINK" onClick={onClose} />
        </div>
        <form
          className="int-mb"
          onSubmit={(e) => {
            e.preventDefault();
            void link();
          }}
        >
          <p className="ap-link-hint">Spekin works on the folder where it is. Nothing is copied, cloned or moved.</p>
          <label className="int-fl">
            <span className="lb">Folder on this computer</span>
            <span className={'int-fi' + (outcome?.at === 'notfound' ? ' ap-link-err' : '')}>
              <input
                ref={pathBox}
                className="ap-live-idea"
                aria-label="Folder on this computer"
                aria-invalid={outcome?.at === 'notfound' ? true : undefined}
                placeholder="/Users/you/Developer/your-project"
                autoComplete="off"
                spellCheck={false}
                value={path}
                onChange={edit(setPath)}
              />
            </span>
            <span className="ap-link-pick">
              {picker?.available ? (
                <IntakeBtn
                  label={picking ? 'Finder is open…' : 'Choose in Finder…'}
                  sm
                  cls="ghost"
                  icon="folder"
                  does="Opens the folder dialog on the Mac that runs Spekin and puts the chosen folder's path here"
                  feature="LINK"
                  onClick={() => void choose()}
                />
              ) : (
                <button type="button" className="sp-btn ghost sm" disabled data-picker="off" data-feature="LINK" data-does="Opens the folder dialog on the Mac that runs Spekin; off here, the note beside it says why" title={picker ? 'Not available: ' + picker.reason : 'Checking…'}>
                  Choose in Finder…
                </button>
              )}
              <span className="int-fh" data-picker-note="">
                {picker === null
                  ? 'Checking whether Finder can open here…'
                  : !picker.available
                    ? 'Choose in Finder is not available: ' + picker.reason + '. Paste the path instead.'
                    : onThisComputer()
                      ? 'Or paste the full path. Mac Finder: right-click the folder, hold Option, Copy "…" as Pathname.'
                      : 'Finder opens on the Mac that runs Spekin, not on this device. On another device, paste the path instead.'}
              </span>
            </span>
            {picking ? (
              <span className="sp-banner warn ap-link-msg" role="status" data-link-state="picking">
                <p>Finder is open on the Mac that runs Spekin. Choose the folder there, or press Cancel in Finder.</p>
              </span>
            ) : pickError ? (
              <span className="sp-banner bad ap-link-msg" role="alert" data-link-state="pickfailed">
                <p>
                  <b>Finder did not open.</b> {pickError} Paste the path instead.
                </p>
              </span>
            ) : null}
          </label>
          <label className="int-fl">
            <span className="lb">
              Name<span>{names.length ? 'suggested from the project; change it if you like' : "optional, the folder's name if empty"}</span>
            </span>
            <span className="int-fi">
              <input
                className="ap-live-idea"
                aria-label="Name"
                placeholder={folderName(path) || 'Milestonium'}
                autoComplete="off"
                value={name}
                onChange={(e) => {
                  setNameTouched(true);
                  edit(setName)(e);
                }}
              />
            </span>
            {names.length ? (
              <span className="ap-link-names" data-name-suggestions="">
                {names.map((c) => (
                  <button
                    key={c.source + c.name}
                    type="button"
                    className="int-chip"
                    aria-pressed={c.name === name}
                    data-does={'Uses ' + c.name + ' (from ' + c.source + ') as the name'}
                    data-feature="LINK"
                    onClick={() => {
                      setNameTouched(true);
                      setName(c.name);
                      if (linked) setOutcome(null);
                    }}
                  >
                    {c.name}
                    <span>{c.source}</span>
                  </button>
                ))}
              </span>
            ) : null}
          </label>
          {linking ? (
            <div className="sp-banner warn ap-link-msg" role="status" data-link-state="linking">
              <p>Reading the folder… (files, task lists, hosting)</p>
            </div>
          ) : outcome ? (
            <Message outcome={outcome} />
          ) : null}
          <button type="submit" hidden data-does="Lets Enter in either field press Link" data-feature="LINK" />
        </form>
        <div className="int-mf">
          <span className="sp-fill" />
          <IntakeBtn label="Cancel" cls="plain" does="Closes the dialog without linking anything" feature="LINK" onClick={onClose} />
          <button
            type="button"
            className="sp-btn ink"
            disabled={linking || (!linked && !path.trim())}
            data-does={linked ? 'Opens the linked project (S59)' : 'Links the folder in place; disabled until a path is typed'}
            data-feature="LINK"
            onClick={() => void link()}
          >
            {linking ? 'Linking…' : linked ? 'Open project' : 'Link'}
          </button>
        </div>
      </div>
    </>
  );
}

export function LinkedStrip({ folders, onOpen }: { folders: LinkedFolder[] | null; onOpen: (id: string) => void }) {
  return (
    <div className="int-strip" data-linked="">
      <div className="int-sh">
        <b>Linked folders</b>
      </div>
      <div className="int-grid">
        {folders?.length ? (
          folders.map((f) => <LinkedCard key={f.id} folder={f} onOpen={() => onOpen(f.id)} />)
        ) : (
          <div className="int-card ap-link-card" data-link-empty="">
            <span className="int-cp">
              {folders ? 'No linked folders yet. Link a folder to work on a project that already exists on this computer, in place.' : 'Reading the linked folders…'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** One linked folder, drawn as a project card (ProjectCard): thumb, name, path, git, the eight stage
 *  dots from the summary's current stage with "n of 8 ready", time and owner. */
export function LinkedCard({ folder: f, onOpen }: { folder: LinkedFolder; onOpen: () => void }) {
  const ready = f.stages.filter((t) => t === 'ok').length;
  const aria = 'Stages: ' + STAGE_NAMES.map((n, i) => n + ' ' + TXT[f.stages[i] ?? 'ring']).join(', ');
  return (
    <article className="int-card ap-link-card" data-link={f.id} data-stage={f.currentStage} tabIndex={-1}>
      <div className="int-thw">
        <button type="button" className="int-th" aria-label={'Open ' + f.name} data-does={'Opens ' + f.name + ': its stages, files, tasks and Deployment (S59)'} data-feature="F626" onClick={onOpen}>
          <ProjectThumb thumb="empty" />
        </button>
      </div>
      <div className="int-cb">
        <button type="button" className="int-cn" data-does={'Opens ' + f.name + ': its stages, files, tasks and Deployment (S59)'} data-feature="F626" onClick={onOpen}>
          {f.name}
          <Pill tone="mute" label="linked" />
        </button>
        <span className="int-cp" title={f.path}>
          {f.path}
        </span>
        <span className="int-cp">{f.present ? f.git : 'Folder not found'}</span>
        <div className="int-cm">
          <span className="int-mk" role="img" aria-label={aria}>
            {f.stages.map((t, i) => (
              <i key={i} className={'dot ' + t} title={(STAGE_NAMES[i] ?? '') + ': ' + TXT[t]} />
            ))}
          </span>
          <em>{ready} of 8 ready</em>
        </div>
        <div className="int-cf">
          <span>{f.lastPush ? 'Pushed ' + day(f.lastPush) : 'Updated ' + day(f.updatedAt)}</span>
          <span className="o">
            <span className="sp-av" aria-hidden="true">
              Y
            </span>
            You
          </span>
        </div>
      </div>
    </article>
  );
}
