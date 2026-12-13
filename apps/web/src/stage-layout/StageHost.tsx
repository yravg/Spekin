// Item 91: wraps a screen's own work (native contracts, deployment, ...) in the shared stage centre:
// its own tab first, then the stage part tab, Files and the viewer, with the Readiness inspector.
// The tab, the open file and the folder live in the link (?tab=, ?file=, ?folder=), as on every type.
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { IconName } from '../ui/Icon';
import { useStageLayout } from './StageLayout';
import { StageMain } from './StageMain';
import { StagePart } from './StageWorkspace';
import { STAGE_PART_TAB } from './stage-data';

export function StageHost({
  label,
  primary,
  banner,
  checklist,
  children,
}: {
  label: string;
  primary?: { label: string; icon: IconName; feature: string };
  banner?: ReactNode;
  checklist?: ReactNode;
  /** The screen's own work, shown under its primary tab. */
  children?: ReactNode;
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
    >
      {active === 'primary' ? children : layout.view ? <StagePart view={layout.view} /> : <p className="lp-empty">Reading the project files…</p>}
    </StageMain>
  );
}
