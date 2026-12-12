import { useEffect, useRef, useState } from 'react';
import { folderName, type LinkedFolder, type LinkedFolders, type LinkOutcome } from '../data/links';
import { Pill } from '../ui/Pill';
import { IntakeBtn, IntakeIconBtn } from './ProjectsHome';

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
  const pathBox = useRef<HTMLInputElement>(null);
  useEffect(() => pathBox.current?.focus(), []);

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
            <span className="int-fh">Paste the full path. Mac Finder: right-click the folder, hold Option, Copy "…" as Pathname.</span>
          </label>
          <label className="int-fl">
            <span className="lb">
              Name<span>optional, the folder's name if empty</span>
            </span>
            <span className="int-fi">
              <input
                className="ap-live-idea"
                aria-label="Name"
                placeholder={folderName(path) || 'Milestonium'}
                autoComplete="off"
                value={name}
                onChange={edit(setName)}
              />
            </span>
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
            data-does={linked ? 'Shows the linked folder in All projects' : 'Links the folder in place; disabled until a path is typed'}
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

export function LinkedStrip({ folders }: { folders: LinkedFolder[] | null }) {
  return (
    <div className="int-strip" data-linked="">
      <div className="int-sh">
        <b>Linked folders</b>
      </div>
      <div className="int-grid">
        {folders?.length ? (
          folders.map((f) => (
            <article key={f.id} className="int-card ap-link-card" data-link={f.id} tabIndex={-1}>
              <div className="int-cb">
                <span className="int-cn">
                  {f.name}
                  <Pill tone="mute" label="linked" />
                </span>
                <span className="int-cp">{f.path}</span>
                <span className="int-cp">{f.present ? f.git : 'Folder not found'}</span>
              </div>
            </article>
          ))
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
