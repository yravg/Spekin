// The address of each part of a real project's Design stage (cards OD-A3 and OD-A5).
export type DesignTab = 'frames' | 'references' | 'style' | 'system';

const PATHS: Record<DesignTab, string> = {
  // Bare /design is the shared Boards view (Item 91). Frames keep an explicit artifact so sharedFirst does not steal them.
  frames: 'design?artifact=frames',
  references: 'design?artifact=references',
  style: 'design?artifact=style',
  system: 'design/system',
};

export const designPath = (projectId: string, tab: DesignTab) => '/p/' + encodeURIComponent(projectId) + '/' + PATHS[tab];
