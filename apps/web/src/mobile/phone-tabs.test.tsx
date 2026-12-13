// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { REAL_SPEC, REAL_TICKETS, STAGES } from '@spekin/sample';
import { phoneTabFor } from './PhoneStageTabs';
import { SamplePhoneTabs } from './SamplePhoneTabs';
import { sectionsOf } from './LivePhoneTabs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(url: string, stage: 'planning' | 'spec', tab: Parameters<typeof SamplePhoneTabs>[0]['tab']) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="*" element={<SamplePhoneTabs projectId="meranti-yard" projectName="Meranti Yard" stage={stage} tab={tab} stages={STAGES} />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return { host, done: () => act(() => root.unmount()) };
}

describe('S61 phone tabs', () => {
  it('the link decides the tab; Design keeps T01', () => {
    expect(phoneTabFor('spec', '/p/x/spec', null)).toBe('Spec');
    expect(phoneTabFor('spec', '/p/x/spec/export', null)).toBe('Export');
    expect(phoneTabFor('spec', '/p/x/spec/records', null)).toBe('Records');
    expect(phoneTabFor('planning', '/p/x/planning', 'tickets')).toBe('Tickets');
    expect(phoneTabFor('planning', '/p/x/planning', 'ticket-t-07')).toBe('Tickets');
    expect(phoneTabFor('planning', '/p/x/planning', 'decisions')).toBe('Decisions');
    expect(phoneTabFor('design', '/p/x/design', null)).toBeNull();
  });

  it('Spec shows the document and the header names the stage, not Frames', () => {
    const { host, done } = mount('/p/meranti-yard/spec', 'spec', 'Spec');
    expect(host.querySelector('[data-screen="S61"]')).not.toBeNull();
    expect(host.querySelector('.mod-chb')?.textContent).toBe('Specification');
    expect(host.querySelectorAll('.rea-psec')).toHaveLength(REAL_SPEC.length);
    expect(host.querySelector('[role="tab"][aria-current="page"]')?.textContent).toBe('Spec');
    expect(host.textContent).not.toContain('Canvas editing is on desktop');
    act(() => (host.querySelector('button[aria-label="Outline"]') as HTMLButtonElement).click());
    expect(host.querySelector('[role="dialog"][aria-label="Spec outline"]')).not.toBeNull();
    done();
  });

  it('Tickets lists, opens one full screen and goes back', () => {
    const { host, done } = mount('/p/meranti-yard/planning?artifact=tickets', 'planning', 'Tickets');
    expect(host.querySelectorAll('.rea-prow')).toHaveLength(REAL_TICKETS.length);
    act(() => (host.querySelector('.rea-prow') as HTMLButtonElement).click());
    expect(host.textContent).toContain('Acceptance');
    expect(host.textContent).toContain('Open in Frontend');
    act(() => (host.querySelector('button[aria-label="Back to tickets"]') as HTMLButtonElement).click());
    expect(host.querySelectorAll('.rea-prow')).toHaveLength(REAL_TICKETS.length);
    done();
  });

  it('Export ticks accepted only and opens the ready sheet', () => {
    const { host, done } = mount('/p/meranti-yard/spec/export', 'spec', 'Export');
    expect(host.querySelectorAll('.rea-pck.off')).toHaveLength(1);
    act(() => ([...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Prepare export')) as HTMLButtonElement).click());
    expect(host.querySelector('[role="dialog"][aria-label="Export ready"]')).not.toBeNull();
    done();
  });

  it('empty, loading and error belong to the asked tab', () => {
    for (const [sim, sel] of [['empty', '.rea-pstate'], ['loading', '[aria-busy="true"]'], ['error', '[role="alert"]']] as const) {
      const { host, done } = mount('/p/meranti-yard/planning?artifact=tickets&sim=' + sim, 'planning', 'Tickets');
      expect(host.querySelector(sel)).not.toBeNull();
      expect(host.textContent).not.toContain('Frames ·');
      done();
    }
  });

  it('a Markdown file becomes numbered sections', () => {
    expect(sectionsOf('# Spec\n\n## Problem\nLate overruns.\n\nMore.\n## Users\nLeads')).toEqual([
      ['1', 'Problem', 'Late overruns.'],
      ['2', 'Users', 'Leads'],
    ]);
  });
});
