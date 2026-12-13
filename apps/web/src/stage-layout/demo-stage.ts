// Item 91: the demo's stage files and tasks in the one shape every project uses (StageView).
// Fictional sample data only; the tasks are the sample tickets of S15.
import { gapCSample } from '../data/source';
import { STAGE_LABELS } from '../data/linked-project';
import { memoryReader, type StageReader, type StageView } from './stage-data';

const FILES: Record<string, string[]> = {
  planning: ['docs/plan/roadmap.md', 'docs/plan/decisions.md', 'docs/plan/pitch.md', 'tasks.json'],
  spec: ['docs/PRD.md', 'docs/spec/variance.md', 'docs/spec/glossary.md'],
  design: ['boards/variance-table.html', 'boards/cost-lines.html', 'assets/logo.svg'],
  frontend: ['web/src/main.tsx', 'web/src/variance/Table.tsx', 'web/src/variance/flags.ts', 'web/src/cost/Lines.tsx'],
  backend: ['server/src/main.rs', 'server/src/variance.rs', 'server/src/cost_lines.rs'],
  integration: ['.github/workflows/ci.yml', 'server/tests/api.rs'],
  testing: ['web/src/variance/flags.test.ts', 'server/tests/variance.rs', 'e2e/variance.spec.ts'],
  deploy: ['deploy/fly.toml', 'CHANGELOG.md'],
};

const SUMMARY: Record<string, string> = {
  planning: 'Interview answers, the decision log and the pitch for the variance table increment.',
  spec: 'Spec r14 with the variance flags and the drill down to cost lines.',
  design: 'Frames for the variance table and the cost lines drawer.',
  frontend: 'The variance table and the cost lines drawer in the web app.',
  backend: 'Variance and cost line endpoints.',
  integration: 'CI and the API tests that join the web app and the server.',
  testing: 'Unit, API and browser checks of the variance flags.',
  deploy: 'The sample site and its releases.',
};

export function demoStageView(id: string, name: string): StageView {
  const tickets = gapCSample().tickets;
  return {
    id,
    name,
    path: '',
    present: true,
    currentStage: 'design',
    git: { branch: 'sample · main', upstream: '', ahead: 0, dirty: 0 },
    stages: Object.keys(FILES).map((sid) => ({ id: sid, name: STAGE_LABELS[sid] ?? sid, files: FILES[sid]!, summary: SUMMARY[sid]! })),
    tasks: [
      {
        path: 'Tickets (S15)',
        items: tickets.map((t) => ({ text: t.id + ' ' + t.title, done: t.st === 'locked' })),
      },
    ],
    site: { status: 'up', overridden: false, responseMs: 180, url: '', checked: 0 },
    lastPush: null,
    releases: [],
  };
}

export const demoReader: StageReader = memoryReader(
  (path) => '# ' + path.split('/').pop() + '\n\nSample file of the demo project. Nothing here is real data; open a linked folder to read your own files.\n',
);
