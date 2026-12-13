import { createContext, useContext, type ReactNode } from 'react';
import { demoProject, sampleData, type SampleDemoDesign, type SampleDemoProject, type SampleDemoStageText } from '../data/source';
import { localizerFor } from './demo-words';

const { CTX_DESIGN, FRAMES, KPIS, PACKAGES, REQS } = sampleData;

/** What S35's Design stage draws for Meranti Yard: the board's own text, unchanged (state gate S35). */
export const MERANTI_DESIGN: SampleDemoDesign = {
  board: 'Variance flows',
  boardSub: '5 frames · 1 reference',
  frames: FRAMES,
  mini: {
    unit: 'USD m · sample',
    cols: ['Package', 'Budget', 'Forecast', 'Var.'],
    kpis: KPIS,
    rows: PACKAGES,
    drawer: {
      title: 'Alerts · 2',
      items: [
        ['P-03 Hook-up', '+6.4% · 2 periods'],
        ['P-01 Jacket', '+5.6% · 3 periods'],
      ],
    },
  },
  reqs: REQS,
  ctx: CTX_DESIGN,
  chat: {
    ask: 'Add an alert drawer to the variance table for packages over 3%.',
    reply: ['Drew ', 'F-04 Alert drawer', ' as a draft. F-03 stays accepted at r6. One gap found.'],
    card: {
      id: 'R-DASH-014',
      t: 'Variance threshold per package',
      bd: 'Flag a package when forecast exceeds budget by more than 3%.',
      rev: 'Accepted r14',
      src: 'Source: brief §2 · REF-02',
    },
    gap: { t: 'No empty state when no package is over', bd: 'Proposed: show “No package over 3% this period”.' },
  },
  inspector: {
    pill: 'Accepted r6',
    edited: 'Frame · Design stage · edited 12:41 by Rina (sample)',
    task: ['T-212', 'Build variance table', 'Frontend · not started', ['mute', 'Open']],
    ac: ['AC-014.2', 'Over-threshold rows flagged'],
  },
  ready: {
    tone: 'warn',
    label: '3 to review',
    text: 'F-04 draft, 1 gap card and 1 proposal wait for review. Nothing is accepted until you review it.',
  },
};

const DemoContext = createContext<SampleDemoProject | null>(null);

/** One project's demo data: a demo card's own (owner, 13 Dec 2026), or none for Meranti Yard and real projects.
 *  Every demo draws the same S35 layout and stage work areas; only this data differs. */
export function DemoProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  return <DemoContext.Provider value={demoProject(projectId)}>{children}</DemoContext.Provider>;
}

export function useDemo(): SampleDemoProject | null {
  return useContext(DemoContext);
}

export function useDemoDesign(): SampleDemoDesign {
  return useContext(DemoContext)?.design ?? MERANTI_DESIGN;
}

type SampleSurface = typeof sampleData;
const merged = new WeakMap<SampleDemoProject, SampleSurface>();

/** The sample surface a stage work area draws: Meranti Yard's exports, with a demo's own in their place. */
export function useSample(): SampleSurface {
  const demo = useContext(DemoContext);
  if (!demo) return sampleData;
  let surface = merged.get(demo);
  if (!surface) {
    // Every Meranti dataset in the demo's own words (sub-views), then the demo's hand-written stage data on top.
    surface = { ...localizerFor(demo)(sampleData), PROJECT: demo.PROJECT, STAGES: demo.STAGES, USAGE: demo.USAGE, ...(demo.sample as Partial<SampleSurface>) };
    merged.set(demo, surface);
  }
  return surface;
}

/** Maps the words a sub-view writes in place (constants, labels) into the active demo's words; identity for Meranti. */
export function useLocalize(): <T>(value: T) => T {
  return localizerFor(useContext(DemoContext));
}

/** A stage's words that the board writes in place (chat, banners, inspector): Meranti Yard's, or the demo's own. */
export function useStageText<K extends keyof SampleDemoStageText>(stage: K, meranti: SampleDemoStageText[K]): SampleDemoStageText[K] {
  return useContext(DemoContext)?.text[stage] ?? meranti;
}
