// Item 91 (ADR 0003, boards S65-S72): one stage layout for every project type. A demo, a native
// live project and a linked folder each give the layout the same shape; only the adapter that fills
// it differs. Nothing here fetches: the adapters (ProjectShell, RealSampleShell, LiveProjectShell,
// LinkedProjectScreen) keep their own data loaders.
import type { FileContentView } from '@spekin/contracts';
import type { LinkedProjectView } from '../data/linked-project';
import type { StageId } from '../data/source';

export type StageKind = 'demo' | 'native' | 'linked';

/** One shape for the stage files, tasks and git state of any project (the linked view is the widest). */
export type StageView = LinkedProjectView;

/** Reads one project file for the document viewer (F681). */
export interface StageReader {
  content(id: string, path: string): Promise<FileContentView>;
}

/** F686 source badge, F682 path and branch chips, F687 Refresh / Unlink. */
export interface StageSourceInfo {
  kind: StageKind;
  /** The linked folder, or null when no folder is linked (demo, native before S60 Link). */
  path: string | null;
  /** "sample · main", "No git", "main · 3 uncommitted". */
  branch: string;
  /** Present only when a folder is linked (F687). */
  onRefresh?: () => void;
  onUnlink?: () => void;
  /** Native without a folder: the path chip offers Link (S60). */
  onLink?: () => void;
  busy?: boolean;
}

export const SOURCE_BADGE: Record<StageKind, string> = {
  demo: 'Demo · sample',
  native: 'Native · live',
  linked: 'Linked · folder',
};

export const SOURCE_STATUS: Record<StageKind, string> = {
  demo: 'Sample data: nothing is saved outside this browser',
  native: 'Live data: this project in Spekin',
  linked: 'Folder data: read from the linked folder on this computer',
};

/** S65-S72: the stage screens of the shared layout, one per stage. */
export const STAGE_SCREEN: Record<StageId, string> = {
  planning: 'S65',
  spec: 'S66',
  design: 'S67',
  frontend: 'S68',
  backend: 'S69',
  integration: 'S70',
  testing: 'S71',
  deploy: 'S72',
};

export const STAGE_ORDER: StageId[] = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'];

/** The branch chip text of a git state (F682). */
export function branchLabel(git: StageView['git']): string {
  if (!git) return 'No git';
  return git.branch + (git.dirty ? ' · ' + git.dirty + ' uncommitted' : '');
}

/** The tasks of one project, counted (F683 task progress, F684 Tasks card). */
export function taskCount(view: Pick<StageView, 'tasks'>): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const t of view.tasks) {
    total += t.items.length;
    done += t.items.filter((i) => i.done).length;
  }
  return { done, total };
}

/** A reader over files held in memory (demo sample files, or a native list fetched up front). */
export function memoryReader(read: (path: string) => Promise<string> | string): StageReader {
  return {
    async content(_id, path) {
      const content = await read(path);
      return { path, content, truncated: false, binary: false };
    },
  };
}

/** The stage's own part tab (F688-F699), the same label on every project type. */
export const STAGE_PART_TAB: Record<StageId, { label: string; icon: 'doc' | 'frame' | 'grid' | 'globe' | 'check' | 'list'; feature: string }> = {
  planning: { label: 'Plans', icon: 'list', feature: 'F688' },
  spec: { label: 'Spec files', icon: 'doc', feature: 'F690' },
  design: { label: 'Boards', icon: 'frame', feature: 'F691' },
  frontend: { label: 'Modules', icon: 'grid', feature: 'F693' },
  backend: { label: 'Modules', icon: 'grid', feature: 'F695' },
  integration: { label: 'Modules', icon: 'grid', feature: 'F696' },
  testing: { label: 'Test files', icon: 'check', feature: 'F698' },
  deploy: { label: 'Deployment', icon: 'globe', feature: 'F699' },
};
