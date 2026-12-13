import { isDemoProjectId, SAMPLE_PROJECT_ID } from '../data/source';

// Audit F-04 (owner, 13 Dec 2026): in live mode the sample screens stay reachable (owner rule, 12 Dec), but their
// controls only note a click. Each one carries a "Demo" badge so nobody mistakes it for their own work.

/** The paths that draw only the sample in live mode. */
export function isDemoPath(path: string): boolean {
  return (
    path === '/p/' + SAMPLE_PROJECT_ID ||
    path.startsWith('/p/' + SAMPLE_PROJECT_ID + '/') ||
    (path.startsWith('/p/') && isDemoProjectId(path.split('/')[2] ?? '')) ||
    path === '/new/interview' ||
    path === '/masuk' ||
    path === '/syarat' ||
    path === '/privasi'
  );
}

export function DemoBadge() {
  return (
    <p className="ap-demo-badge" role="note" aria-label="Demo screen" data-demo-badge="">
      <b>Demo</b>
      <span>Sample data. Buttons here show the design; nothing is saved.</span>
    </p>
  );
}
