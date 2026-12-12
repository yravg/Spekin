// The address of each part of a real project's Design stage (cards OD-A3 and OD-A5).
export type DesignTab = 'frames' | 'references' | 'style' | 'system';

const PATHS: Record<DesignTab, string> = {
  frames: 'design',
  references: 'design?artifact=references',
  style: 'design?artifact=style',
  system: 'design/system',
};

export const designPath = (projectId: string, tab: DesignTab) => '/p/' + encodeURIComponent(projectId) + '/' + PATHS[tab];
