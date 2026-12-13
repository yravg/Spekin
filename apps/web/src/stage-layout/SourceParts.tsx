// Item 91 shared top-bar parts, the same on every project type (boards S65-S72).
// Markup mirrors docs/design/spekin-canvas/kit.mjs sourceParts(): same classes, labels and order.
import { useState } from 'react';
import { Icon } from '../ui/Icon';
import { SOURCE_BADGE, type StageSourceInfo } from './stage-data';

function copyText(text: string) {
  try {
    void navigator.clipboard?.writeText(text);
  } catch {
    // Copy is a convenience; the path stays visible in the chip.
  }
}

/** F721 source badge, F717 path and branch chips. Placed after the screen chip. */
export function SourceParts({ source, onCopied }: { source: StageSourceInfo; onCopied?: () => void }) {
  return (
    <>
      <span className="sp-chip spk-src" data-source={source.kind} data-feature="F721" title="Where this project's data comes from">
        {SOURCE_BADGE[source.kind]}
      </span>
      {source.path ? (
        <button
          type="button"
          className="sp-chip spk-path"
          title={source.path + ' — click to copy'}
          data-does="Copies the linked folder path"
          data-feature="F717"
          onClick={() => {
            copyText(source.path ?? '');
            onCopied?.();
          }}
        >
          <Icon name="link" size={12} />
          <code>{source.path}</code>
        </button>
      ) : source.onLink ? (
        <button
          type="button"
          className="sp-chip spk-path"
          data-does="Opens Link a folder: link the folder that holds this project's work (S60)"
          data-feature="F717"
          onClick={source.onLink}
        >
          <Icon name="link" size={12} />
          No folder linked
        </button>
      ) : null}
      <span className="sp-chip spk-branch" data-feature="F717" title="Git branch and uncommitted files">
        {source.branch}
      </span>
    </>
  );
}

/** F722 Refresh / Unlink: shown whenever a folder is linked, on native and linked projects alike. Unlink asks first,
 * with the same confirm on both types (Aside review, 14 Dec); the folder on disk is never touched. */
export function FolderActions({ source }: { source: StageSourceInfo }) {
  const [asking, setAsking] = useState(false);
  if (!source.path || (!source.onRefresh && !source.onUnlink)) return null;
  return (
    <span className="spk-folder-acts" data-feature="F722">
      {source.onRefresh ? (
        <button
          type="button"
          className="sp-btn sm"
          data-does="Reads the folder again: files, task lists, hosting and git"
          data-feature="F722"
          disabled={source.busy}
          onClick={source.onRefresh}
        >
          <Icon name="history" size={14} />
          Refresh
        </button>
      ) : null}
      {source.onUnlink && !asking ? (
        <button
          type="button"
          className="sp-btn plain sm"
          data-does="Asks before it removes the link to this folder; the folder on disk is never touched"
          data-feature="F722"
          disabled={source.busy}
          onClick={() => setAsking(true)}
        >
          Unlink
        </button>
      ) : null}
      {source.onUnlink && asking ? (
        <span className="spk-unlink-ask" role="alertdialog" aria-label="Unlink this folder?" data-feature="F722">
          <span>Unlink this folder? The folder on disk is not touched.</span>
          <button
            type="button"
            className="sp-btn sm ink"
            data-does="Removes the link record; the folder on disk is never touched"
            data-feature="F722"
            disabled={source.busy}
            onClick={() => {
              setAsking(false);
              source.onUnlink?.();
            }}
          >
            Unlink
          </button>
          <button type="button" className="sp-btn plain sm" data-does="Keeps the folder linked" data-feature="F722" onClick={() => setAsking(false)}>
            Keep
          </button>
        </span>
      ) : null}
    </span>
  );
}
