// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { RealSampleShell } from './RealSampleShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | null = null;

function openSample(path: string) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/p/meranti-live/planning" element={<RealSampleShell stage="planning" />} />
          <Route path="/p/meranti-live/:stage" element={<RealSampleShell />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

const clickButton = (host: HTMLElement, label: string) => {
  const btn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  expect(btn, `button "${label}"`).toBeTruthy();
  act(() => btn!.click());
};

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('S60 real stages sample', () => {
  it('renders Frontend contracts with C-04 unfolded and gate strip', () => {
    const host = openSample('/p/meranti-live/frontend');
    expect(host.textContent).toContain('04 Frontend');
    expect(host.textContent).toContain('Stage gate: not passed');
    expect(host.textContent).toContain('C-04');
    expect(host.textContent).toContain('Run C-04 again');
  });

  it('renders Deployment with Push confirm dialog on click', () => {
    const host = openSample('/p/meranti-live/deploy');
    expect(host.textContent).toContain('08 Deployment');
    clickButton(host, 'Push…');
    expect(host.querySelector('[role="dialog"][aria-label="Push confirm"]')).not.toBeNull();
  });

  it('renders Folder not found banner when ?sim=gone', () => {
    const host = openSample('/p/meranti-live/deploy?sim=gone');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Folder not found');
  });
});

describe('S63 PRD interview sample', () => {
  it('starts the interview, shows Indonesian tooltip on Enough button, and accepts PRD r1', () => {
    const host = openSample('/p/meranti-live/planning');
    expect(host.textContent).toContain('Let’s write the PRD together');
    clickButton(host, 'Start the interview');
    const enough = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Enough, write the PRD');
    expect(enough?.getAttribute('title')).toBe('Cukup, buat PRD');
    act(() => enough!.click());
    expect(host.textContent).toContain('prd.md');
    clickButton(host, 'Accept PRD r1');
    expect(host.textContent).toContain('What happens next');
  });
});
