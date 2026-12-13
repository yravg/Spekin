// S59 Linked project (added after the canvas, 12 Dec 2026): two fictional folders linked in place beside the
// Meranti Yard sample. The board (boards-linked.mjs) and the app's sample mode (apps/web/src/data/linked-project.ts)
// read this one object, so numbers cannot drift. Times are UTC seconds at midday, so a date reads the same anywhere.
const day = (y, m, d) => Date.UTC(y, m - 1, d, 12) / 1000;

export const LINKED = {
  // Your own projects beside the links, for the rail (Projects count and Recent).
  projects: [{ id: 'meranti-yard', name: 'Meranti Yard', createdAt: day(2026, 11, 2) * 1000 }],
  links: [
    {
      id: 'meranti-site',
      name: 'Meranti site',
      path: '/Users/you/Developer/meranti-site',
      present: true,
      current_stage: 'deploy',
      updated_at: day(2026, 12, 12),
      git: { branch: 'main', upstream: 'origin/main', ahead: 2, files: ['src/pages/variance.tsx', 'docs/plan.md', 'notes.txt'] },
      outgoing: [
        { hash: '9c1d2e0', subject: 'Weekly digest: draft template' },
        { hash: '5aa7b31', subject: 'Tonnage per crane: first query' },
      ],
      site: { status: 'up', overridden: false, response_ms: 182, url: 'https://meranti-site.example', checked: day(2026, 12, 12) },
      last_push: day(2026, 12, 10),
      releases: [
        { tag: 'v1.4.0', commit: 'a41c9e2', date: day(2026, 12, 2), notes: 'Variance alerts per package' },
        { tag: 'v1.3.1', commit: '7be0d13', date: day(2026, 11, 21), notes: 'Fix: rounding in the tonnage column' },
        { tag: 'v1.3.0', commit: '3f2a8c4', date: day(2026, 11, 14), notes: 'Packages page' },
      ],
      stages: {
        planning: ['README.md', 'docs/plan.md', 'docs/roadmap.md'],
        spec: ['docs/spec/variance-alerts.md', 'docs/spec/packages.md'],
        design: ['design/tokens.json', 'design/variance-table.png'],
        frontend: ['src/app.ts', 'src/pages/variance.tsx', 'src/pages/packages.tsx', 'src/ui/table.tsx'],
        backend: ['api/server.ts', 'api/routes/variance.ts'],
        integration: ['.github/workflows/ci.yml'],
        testing: ['tests/variance.test.ts', 'tests/packages.test.ts'],
        deploy: ['vercel.json', 'CNAME'],
      },
      summaries: {},
      tasks: [
        {
          path: 'TODO.md',
          items: [
            { text: 'Alert when a package passes 90% of budget', done: true },
            { text: 'Export the variance table to CSV', done: true },
            { text: 'Weekly digest e-mail', done: false },
            { text: 'Tonnage per crane', done: false },
          ],
        },
      ],
      contents: {
        'docs/plan.md': "# Meranti site · Planning\n\n## Goal\nGive project controls engineers a live cost-variance tracker per work package without spreadsheets.\n\n## Milestones\n- **M1 · Variance table** — package rows, budget vs forecast, 90% alert pill.\n- **M2 · CSV export** — download filtered rows for weekly cost meetings.\n- **M3 · Weekly digest** — Monday summary e-mail for packages over threshold.\n\n## Decisions\n- Keep money in exact cents until display.\n- Read monthly forecasts from the cost export CSV.\n",
        'docs/spec/variance-alerts.md': "# Variance alerts specification\n\n## Overview\nFlag any work package whose forecast exceeds its budget threshold so the controls lead spots overruns early.\n\n## R-01 Alert threshold\nA package shows a warning pill at 90% of budget and a critical alert above 100%.\n\n| Package | Budget | Forecast | Status |\n| --- | --- | --- | --- |\n| P-01 Jacket | 18.4 m | 19.4 m | Overrun |\n| P-02 Topsides | 24.0 m | 23.1 m | On track |\n| P-03 Hook-up | 11.2 m | 11.9 m | Overrun |\n\n## R-02 Drill-down\nClicking a flagged package opens its cost-line breakdown in the side drawer.\n",
        'docs/spec/packages.md': "# Packages register specification\n\n## R-03 Package list\nList every active work package with budget, actuals, forecast, and variance percentage.\n",
        'src/app.ts': "import { createRoot } from 'react-dom/client';\nimport { VariancePage } from './pages/variance';\n\nconst root = createRoot(document.getElementById('root')!);\nroot.render(<VariancePage />);\n",
      },
    },
    {
      id: 'old-site',
      name: 'Old site',
      path: '/Users/you/Developer/old-site',
      present: false,
      current_stage: 'planning',
      updated_at: day(2026, 12, 5),
      git: null,
      outgoing: [],
      site: { status: 'not_set', overridden: false, response_ms: 0, url: '', checked: 0 },
      last_push: null,
      releases: [],
      stages: { planning: [], spec: [], design: [], frontend: [], backend: [], integration: [], testing: [], deploy: [] },
      summaries: {},
      tasks: [],
      contents: {},
    },
  ],
};
