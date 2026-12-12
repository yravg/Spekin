// @vitest-environment jsdom
// S59 Linked project (approved 12 Dec 2026): every board state from the shared sample, by clicks.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleLinkedProject, type LinkedProjectSource } from '../data/linked-project';
import { LinkedProjectScreen } from './LinkedProjectScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Where() {
  const at = useLocation();
  return <p data-where>{at.pathname + at.search}</p>;
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function draw(path: string, source: LinkedProjectSource = sampleLinkedProject()) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/l/:link"
            element={
              <>
                <LinkedProjectScreen source={source} />
                <Where />
              </>
            }
          />
          <Route path="/p/:project/:stage" element={<Where />} />
          <Route path="/projects" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
  await settle();
}
const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...container.querySelectorAll<HTMLElement>(sel)];
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const tab = (name: string) => $$('.lp-st').find((b) => b.querySelector('span')?.textContent === name);
const text = (sel: string) => $(sel)?.textContent ?? '';

describe('S59 Linked project', () => {
  it('opens on its current stage with the card dots, the head and the rail', async () => {
    await draw('/l/meranti-site');
    expect($('[data-screen="S59"]')?.getAttribute('data-linked-project')).toBe('ready');
    expect(text('.lp-title')).toBe('Meranti sitelinkedDeployment · live');
    expect(text('.lp-path')).toBe('/Users/you/Developer/meranti-site' + 'main · 3 uncommitted · 2 ahead of origin/main');
    expect($$('.lp-st .dot').map((d) => d.className)).toEqual(Array(8).fill('dot ok'));
    expect(text('.lp-ready')).toBe('8 of 8 readyDeployment: released v1.4.0, site up');
    expect($$('.int-rail .int-rp').map((b) => b.textContent)).toEqual(['Meranti site', 'Old site', 'Meranti Yard']);
    expect(text('.int-rail .int-nav[aria-current="page"] .n')).toBe('1');
    expect($('.lp-sum')).not.toBeNull();
  });

  it('stages: Frontend lists its files, the empty summary and the task list', async () => {
    await draw('/l/meranti-site');
    await click(tab('Frontend'));
    expect(text('[data-where]')).toBe('/l/meranti-site?stage=frontend');
    expect(text('.lp-files .lp-sh')).toBe('Files4 in Frontend, read in place');
    expect($$('.lp-file span').map((s) => s.textContent)).toEqual(['src/app.ts', 'src/pages/variance.tsx', 'src/pages/packages.tsx', 'src/ui/table.tsx']);
    expect(text('[data-feature="F630"] .lp-empty')).toBe('Nothing written yet. Say what Frontend holds in this folder; the files stay as they are.');
    expect(text('[data-feature="F629"] .lp-sh')).toBe('Task listTODO.md · 2 of 4 done');
    expect($$('.lp-tasks li.done')).toHaveLength(2);
  });

  it('a file: read-only, numbered lines; × and Esc close it', async () => {
    await draw('/l/meranti-site?stage=frontend');
    await click($$('.lp-file').find((b) => b.textContent === 'src/app.ts'));
    expect(text('.lp-view .lp-sh')).toBe('src/app.tsread-only · 5 lines · from the folder');
    expect($$('.lp-code > span')).toHaveLength(5);
    expect($('.lp-file.on')?.textContent).toBe('src/app.ts');
    await click($('.lp-view [aria-label="Close src/app.ts"]'));
    expect($('.lp-view')).toBeNull();
    await click($$('.lp-file')[0]);
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    await settle();
    expect($('.lp-view')).toBeNull();
  });

  it('Deployment: summary first, then the releases newest first; the site is checked on open', async () => {
    const source = sampleLinkedProject();
    const check = vi.spyOn(source, 'check');
    await draw('/l/meranti-site?stage=frontend', source);
    await click(tab('Deployment'));
    expect(check).toHaveBeenCalledWith('meranti-site');
    expect($$('.lp-kv').map((k) => k.textContent)).toEqual([
      'Live siteUp 182 msmeranti-site.example · checked 12 Dec 2026',
      'Latest releasev1.4.02 Dec 2026 · a41c9e2',
      'Last push10 Dec 2026newest commit on origin/main',
      'Uncommitted3 filesmain · 2 commits not pushed',
    ]);
    expect($$('.lp-rel li b').map((b) => b.textContent)).toEqual(['v1.4.0', 'v1.3.1', 'v1.3.0']);
  });

  it('Push asks first: branch, upstream, the commits, then Push', async () => {
    const source = sampleLinkedProject();
    const push = vi.spyOn(source, 'push');
    await draw('/l/meranti-site?stage=deploy', source);
    await click($$('.lp-sumacts button').find((b) => b.textContent === 'Push'));
    expect(text('[role="dialog"][aria-label="Push to origin"] .int-mb p')).toBe(
      'Pushes main to origin/main: 2 commits. Never forced; a branch without an upstream is not pushed.',
    );
    expect($$('.lp-commits li').map((l) => l.textContent)).toEqual(['9c1d2e0Weekly digest: draft template', '5aa7b31Tonnage per crane: first query']);
    expect(text('.lp-hint')).toBe('3 uncommitted files stay on this computer. Commit them first if they should go too.');
    expect(push).not.toHaveBeenCalled();
    await click($$('[role="dialog"] .sp-btn.ink').find((b) => b.textContent === 'Push 2 commits'));
    expect(push).toHaveBeenCalledWith('meranti-site', 'main', 2);
    expect($('[role="dialog"][aria-label="Push to origin"]')).toBeNull();
  });

  it('folder not found: banner with Relink and Unlink, stages off, Refresh later', async () => {
    await draw('/l/old-site');
    expect(text('.lp-title')).toBe('Old sitelinkedFolder not found');
    expect(text('.lp-gone p')).toBe(
      'Folder not found. /Users/you/Developer/old-site is not there any more. Relink points this project at the folder where it is now; its stages, words and history stay.',
    );
    expect($$('.lp-st').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect(text('.lp-ready')).toBe('0 of 8 ready');
    expect($('.lp-acts [data-later]')?.textContent).toBe('Refresh');
    await click($$('.lp-gone button').find((b) => b.textContent === 'Relink…'));
    expect($('[role="dialog"][aria-label="Relink"]')).not.toBeNull();
  });

  it('Unlink goes back to Projects without reading the removed link again', async () => {
    const source = sampleLinkedProject();
    const unlink = vi.spyOn(source, 'unlink');
    await draw('/l/old-site', source);
    const open = vi.spyOn(source, 'open');
    await click($$('.lp-gone button').find((b) => b.textContent === 'Unlink'));
    expect(unlink).toHaveBeenCalledWith('old-site');
    expect(open).not.toHaveBeenCalled();
    expect(text('[data-where]')).toBe('/projects');
  });

  it('writes a stage summary and keeps it', async () => {
    await draw('/l/meranti-site?stage=frontend');
    await click($$('[data-feature="F630"] button').find((b) => b.textContent === 'Write a summary'));
    const box = $('[data-feature="F630"] textarea') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'The React screens.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click($$('[data-feature="F630"] button').find((b) => b.textContent === 'Save'));
    expect(text('[data-feature="F630"] .lp-empty')).toBe('The React screens.');
  });

  it('a link that does not exist says so', async () => {
    await draw('/l/nothing-here');
    expect($('[data-screen="S59"]')?.getAttribute('data-linked-project')).toBe('missing');
    expect(text('.lp-empty')).toBe('No folder is linked under “nothing-here”.');
  });
});
