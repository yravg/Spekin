// Item 91 F680: the Files tab every project shows beside its artifact tabs.
// Markup mirrors docs/design/spekin-canvas/kit.mjs filesTab().
import { Icon } from '../ui/Icon';
import { useStageLayout } from './StageLayout';

export function FilesTab({ selected = false, count, onClick }: { selected?: boolean; count?: number; onClick?: () => void }) {
  const layout = useStageLayout();
  return (
    <button
      type="button"
      role="tab"
      className="sp-tab spk-files-tab"
      aria-selected={selected ? 'true' : 'false'}
      data-does="Shows the project files: folders first, then the files of the folder picked; a file opens in the document viewer"
      data-feature="F680"
      onClick={() => (onClick ? onClick() : layout?.openFiles())}
    >
      <Icon name="layers" size={14} />
      Files
      {count === undefined ? null : <span className="lp-tab-n">{count}</span>}
    </button>
  );
}
