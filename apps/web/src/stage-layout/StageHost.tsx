// Item 91: wraps a screen's own work (native contracts, deployment, ...) in the shared stage centre:
// its own tab first, then the stage part tab, Files and the viewer, with the Readiness inspector.
// The tab, the open file and the folder live in the link (?tab=, ?file=, ?folder=), as on every type.
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';
import { useStageLayout } from './StageLayout';
import { StageMain } from './StageMain';
import { StagePart } from './StageWorkspace';
import { STAGE_PART_TAB } from './stage-data';

/** An older view of the stage (e.g. the spec document, the design frames) shown as a tab that opens its own address. */
export interface OlderView {
  label: string;
  icon: IconName;
  go: () => void;
}

export function StageHost({
  label,
  primary,
  banner,
  checklist,
  views = [],
  children,
}: {
  label: string;
  primary?: { label: string; icon: IconName; feature: string };
  banner?: ReactNode;
  checklist?: ReactNode;
  /** The screen's own work, shown under its primary tab. */
  children?: ReactNode;
  /** Older views of this stage, as tabs after Files (Item 91, Aside review 14 Dec). */
  views?: OlderView[];
}) {
  const layout = useStageLayout();
  const [search, setSearch] = useSearchParams();
  if (!layout) return <section className="sp-main" aria-label={label}>{banner}{children}</section>;
  const tab = search.get('tab');
  const file = search.get('file');
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(search);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setSearch(p);
  };
  const tabs = [...(primary && children ? [{ id: 'primary', ...primary }] : []), { id: 'part', ...STAGE_PART_TAB[layout.stage] }];
  const active = tab === 'files' ? 'files' : tab === 'part' || !(primary && children) ? 'part' : 'primary';
  return (
    <StageMain
      label={label}
      tabs={tabs}
      active={active}
      onTab={(id) => set({ tab: id === 'primary' ? null : id, file: null, folder: null })}
      file={file}
      folder={search.get('folder') ?? ''}
      onCloseFile={() => set({ file: null })}
      banner={banner}
      checklist={checklist}
      extraTabs={views.map((v) => (
        <button
          key={v.label}
          type="button"
          role="tab"
          className="sp-tab spk-older-tab"
          aria-selected="false"
          data-does={'Opens ' + v.label + ' for this stage'}
          data-feature="F104"
          onClick={v.go}
        >
          <Icon name={v.icon} size={14} />
          {v.label}
        </button>
      ))}
    >
      {active === 'primary' ? children : layout.view ? <StagePart view={layout.view} /> : <p className="lp-empty">Reading the project files…</p>}
    </StageMain>
  );
}
