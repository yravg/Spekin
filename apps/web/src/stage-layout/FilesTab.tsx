// Item 91 F715: the Files tab every project shows beside its artifact tabs.
// Markup mirrors docs/design/spekin-canvas/kit.mjs filesTab().
import { Icon } from '../ui/Icon';
import { useStageLayout } from './StageLayout';
import { STAGE_PART_TAB } from './stage-data';

export function FilesTab({ selected = false, count, onClick }: { selected?: boolean; count?: number; onClick?: () => void }) {
  const layout = useStageLayout();
  return (
    <button
      type="button"
      role="tab"
      className="sp-tab spk-files-tab"
      aria-selected={selected ? 'true' : 'false'}
      data-does="Shows the project files: folders first, then the files of the folder picked; a file opens in the document viewer"
      data-feature="F715"
      onClick={() => (onClick ? onClick() : layout?.openFiles())}
    >
      <Icon name="layers" size={14} />
      Files
      {count === undefined ? null : <span className="lp-tab-n">{count}</span>}
    </button>
  );
}

/** Item 91 (Aside review, 14 Dec): from an older view of a stage, the tab back to the shared stage part. */
export function StagePartTab({ onClick }: { onClick: () => void }) {
  const layout = useStageLayout();
  if (!layout) return null;
  const part = STAGE_PART_TAB[layout.stage];
  return (
    <button
      type="button"
      role="tab"
      className="sp-tab spk-part-tab"
      aria-selected="false"
      data-does={'Shows ' + part.label + ' for this stage in the shared stage view'}
      data-feature={part.feature}
      onClick={onClick}
    >
      <Icon name={part.icon} size={14} />
      {part.label}
    </button>
  );
}
