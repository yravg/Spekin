// @vitest-environment jsdom
// Bug 13 Dec 2026 (Enrico): every demo opened Meranti Yard; then every stage but Design still drew Meranti's
// artifacts. Each demo card's project draws its own data in all eight stages, in the same S35 layout.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useRoutes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { routes } from './routes';
import { sampleData } from './data/source';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAGES = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'];
const DEMOS = Object.keys(sampleData.DEMO_PROJECTS);
// Names that belong to Meranti Yard's artifacts only: its requirements, entity, packages, build, frames and words.
const MERANTI_ARTIFACTS = /R-DASH|Variance|variance|VarianceAlert|Meranti|meranti|(?<![A-Z])P-0[1-4](?!\d)|Jacket|Hook-up|cost line|EAC|build 0412|inc-2-alerts|Alert drawer|REF-02|Site cost report|site-costs/;

async function draw(path: string) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  function App() {
    return useRoutes(routes);
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    ),
  );
  const text = el.textContent ?? '';
  const screen = el.querySelector('[data-screen]')?.getAttribute('data-screen') ?? null;
  await act(async () => root.unmount());
  el.remove();
  return { text, screen };
}

describe('every stage of a demo project draws its own data (13 Dec 2026)', () => {
  it('has the six demos other than Meranti Yard', () => {
    expect(DEMOS).toEqual(['kenari-fleet', 'bakau-permits', 'pelita-clinic', 'rawa-warehouse', 'tembaga-quote', 'sagu-field']);
  });

  for (const id of DEMOS) {
    const demo = sampleData.DEMO_PROJECTS[id]!;
    it.each(STAGES)(id + ' %s: own name, a screen, no Meranti artifact', async (stage) => {
      const { text, screen } = await draw('/p/' + id + '/' + stage);
      expect(screen).not.toBeNull();
      expect(screen).not.toBe('NOTFOUND');
      expect(text).toContain(demo.PROJECT.name);
      expect(text.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
    });
  }

  it.each([
    ['planning', 'GAPA_LOG'],
    ['backend', 'BACKEND'],
    ['testing', 'GAPD_REVIEW'],
  ] as const)('kenari-fleet %s draws its own %s', async (stage, key) => {
    const { text } = await draw('/p/kenari-fleet/' + stage);
    const own = sampleData.DEMO_PROJECTS['kenari-fleet']!.sample;
    const probe =
      key === 'GAPA_LOG' ? own.GAPA_LOG[2]!.dec : key === 'BACKEND' ? own.BACKEND.contract.name : (own.GAPD_REVIEW as { findings: string[][] }).findings[0]![2]!;
    expect(text).toContain(probe);
  });

  it('keeps Meranti Yard on its own artifacts', async () => {
    for (const stage of ['planning', 'backend', 'testing']) {
      const { text } = await draw('/p/meranti-yard/' + stage);
      expect(text).toMatch(/Variance|variance|R-DASH/);
    }
  });
});

// Live proof, 14 Dec 2026: at 390x844 the phone shells (S61 tabs, T01 tablet and phone) still drew Meranti's frames,
// findings and requirement ids in every demo. The phone and the tablet draw the demo's own data too.
describe('a demo project on a phone or tablet draws its own data (14 Dec 2026)', () => {
  const PHONE_PATHS = [...STAGES, 'planning?artifact=pitch', 'planning?artifact=tickets', 'planning?artifact=decisions', 'spec/records', 'spec/export'];
  for (const [width, tier] of [[390, 'phone'], [800, 'tablet']] as const) {
    for (const id of DEMOS) {
      const demo = sampleData.DEMO_PROJECTS[id]!;
      it.each(tier === 'phone' ? PHONE_PATHS : STAGES)(tier + ' ' + id + ' %s: own name, no Meranti artifact', async (path) => {
        const was = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
        try {
          const { text, screen } = await draw('/p/' + id + '/' + path);
          expect(screen).not.toBeNull();
          expect(text).toContain(demo.PROJECT.name);
          expect(text.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
        } finally {
          Object.defineProperty(window, 'innerWidth', { configurable: true, value: was });
        }
      });
    }
  }
});
