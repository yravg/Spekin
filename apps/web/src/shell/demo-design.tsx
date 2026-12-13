import { createContext, useContext, type ReactNode } from 'react';
import { demoProject, sampleData, type SampleDemoDesign } from '../data/source';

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
    reply: [
      'Drew ',
      'F-04 Alert drawer',
      ' as a draft. F-03 stays accepted at r6. One gap found.',
    ],
    card: {
      id: 'R-DASH-014',
      t: 'Variance threshold per package',
      bd: 'Flag a package when forecast exceeds budget by more than 3%.',
      rev: 'Accepted r14',
      src: 'Source: brief §2 · REF-02',
    },
    gap: {
      t: 'No empty state when no package is over',
      bd: 'Proposed: show “No package over 3% this period”.',
    },
  },
  inspector: {
    pill: 'Accepted r6',
    edited: 'Frame · Design stage · edited 12:41 by Rina (sample)',
    task: [
      'T-212',
      'Build variance table',
      'Frontend · not started',
      ['mute', 'Open'],
    ],
    ac: ['AC-014.2', 'Over-threshold rows flagged'],
  },
  ready: {
    tone: 'warn',
    label: '3 to review',
    text: 'F-04 draft, 1 gap card and 1 proposal wait for review. Nothing is accepted until you review it.',
  },
};

const DemoDesignContext = createContext<SampleDemoDesign>(MERANTI_DESIGN);

/** The Design stage's data for one project: a demo card's own, else Meranti Yard's (owner, 13 Dec 2026).
 *  Every demo draws the same S35 layout; only this data differs. */
export function DemoDesignProvider({
  projectId,
  children,
}: {
  projectId: string;
  children: ReactNode;
}) {
  const design = demoProject(projectId)?.design ?? MERANTI_DESIGN;
  return (
    <DemoDesignContext.Provider value={design}>
      {children}
    </DemoDesignContext.Provider>
  );
}

export function useDemoDesign(): SampleDemoDesign {
  return useContext(DemoDesignContext);
}
