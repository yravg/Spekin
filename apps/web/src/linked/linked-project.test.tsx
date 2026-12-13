// @vitest-environment jsdom
// S59 Linked project (Item 71, 13 Dec 2026): full 8-stage Spekin workspace shell and structured stage views.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleLinkedProject, type LinkedProjectSource } from '../data/linked-project';
import { cleanFiles, pickPrimarySpecDoc } from './linked-helpers';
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
const stageBtn = (id: string) => $(`.sp-stage[data-stage="${id}"]`);
const text = (sel: string) => $(sel)?.textContent ?? '';

describe('S59 Linked project (full 8-stage workspace)', () => {
  it('opens in the full 8-stage workspace shell with TopBar, ScreenChip, FavStar, StageBar and Inspector', async () => {
    await draw('/l/meranti-site');
    // Item 91: the linked folder opens in the shared stage layout; its current stage (08 Deployment) is S72.
    expect($('[data-screen="S72"][data-source="linked"]')?.getAttribute('data-linked-project')).toBe('ready');
    expect($('.sp-app[data-screen="S72"]')).not.toBeNull();
    expect(text('.sp-proj')).toContain('Meranti site');
    expect(text('[data-screen-chip="S72"]')).toBe('S72');
    expect(text('[data-feature="F721"]')).toBe('Linked · folder');
    expect($('.sp-star')).not.toBeNull();
    expect(text('.spk-path')).toBe('/Users/you/Developer/meranti-site');
    expect($$('.sp-stage')).toHaveLength(8);
    expect($$('.sp-stage .dot').map((d) => d.className)).toEqual(Array(8).fill('dot ok'));
    // Aside review (14 Dec): the same left column as demo and native, About then a disabled chat slot.
    expect($('.sp-chat .spk-about')).not.toBeNull();
    expect(($('.sp-chat textarea') as HTMLTextAreaElement | null)?.disabled).toBe(true);
    expect(text('.sp-chat')).toContain('Chat comes when linked folders can run agents');
    expect($('.int-rp')).toBeNull();
    expect($('.sp-insp')).not.toBeNull();
    expect($('.lp-sum')).not.toBeNull();
  });

  it('01 Planning renders plan markdown and parsed task lists', async () => {
    await draw('/l/meranti-site?stage=planning');
    expect(text('.lp-shd h1')).toBe('01 Planning');
    expect(text('.lp-md')).toContain('Meranti site · Planning');
    expect(text('[data-feature="F719"] .lp-sh')).toBe('Task listTODO.md · 2 of 4 done');
    expect($$('.spk-ready .lp-tasks li.done')).toHaveLength(2);
  });

  it('02 Specification renders real spec markdown with doc switcher and Source toggle', async () => {
    await draw('/l/meranti-site?stage=spec');
    expect(text('.lp-shd h1')).toBe('02 Specification');
    expect($$('.lp-docbtn').length).toBe(2);
    expect(text('.lp-md .sp-doc')).toContain('Variance alerts specification');
    expect(text('.lp-md .sp-doc')).toContain('P-01 Jacket');
    await click($$('.lp-docbtn')[1]);
    expect(text('.lp-md .sp-doc')).toContain('Packages register specification');
    await click($$('.lp-shd-acts button').find((b) => b.textContent?.includes('Source')));
    expect($('.lp-md pre.lp-code')).not.toBeNull();
  });

  it('03 Design shows detected tokens and visual assets in structured cards', async () => {
    await draw('/l/meranti-site?stage=design');
    expect(text('.lp-shd h1')).toBe('03 Design');
    expect(text('.lp-work')).toContain('Design system & tokens');
    expect(text('.lp-work')).toContain('design/tokens.json');
    expect(text('.lp-work')).toContain('Visual assets');
    expect(text('.lp-work')).toContain('variance-table.png');
  });

  it('04 Frontend shows grouped module cards, task list, and grouped searchable Files tab', async () => {
    await draw('/l/meranti-site');
    await click(stageBtn('frontend'));
    expect(text('[data-where]')).toBe('/l/meranti-site?stage=frontend');
    expect(text('.lp-shd h1')).toBe('04 Frontend');
    expect($$('.lp-mcard .lp-sh b').map((b) => b.textContent)).toEqual(['src', 'src/pages', 'src/ui']);
    expect(text('[data-feature="F720"] p')).toBe('Nothing written yet. Say what Frontend holds in this folder; the files stay as they are.');
    // Switch to Files tab (Clausarium-style subfolder Explorer)
    await click($$('.sp-tab').find((b) => b.textContent?.startsWith('Files')));
    expect($('[data-testid="linked-folder-explorer"]')).not.toBeNull();
    expect(text('.lp-fz-counts')).toBe('3 folders · 4 files');
    expect($$('.lp-fz-scope').map((b) => b.textContent)).toContain('All (Project Root)');
    expect($('.lp-fz-find input')).not.toBeNull();
    // Expand tree and switch to All (Project Root) scope
    await click($$('.lp-fz-scope').find((b) => b.textContent === 'All (Project Root)'));
    expect(text('.lp-fz-counts')).toContain('18 files');
    await click($$('.lp-fz-vtab').find((b) => b.textContent?.startsWith('Find Files')));
    expect($$('.lp-fz-list .lp-file').length).toBe(18);
  });

  it('a file: read-only, numbered lines; × and Esc close it', async () => {
    await draw('/l/meranti-site?stage=frontend');
    await click($$('.lp-file').find((b) => b.textContent === 'app.ts'));
    expect(text('.lp-view .lp-sh')).toBe('src/app.tsread-only · 5 lines · from the folder');
    expect($$('.lp-code > span')).toHaveLength(5);
    await click($('.lp-view [aria-label="Close src/app.ts"]'));
    expect($('.lp-view')).toBeNull();
    await click($$('.lp-file')[0]);
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    await settle();
    expect($('.lp-view')).toBeNull();
  });

  it('Deployment: summary first, then releases newest first; live site checked on open', async () => {
    const source = sampleLinkedProject();
    const check = vi.spyOn(source, 'check');
    await draw('/l/meranti-site?stage=frontend', source);
    await click(stageBtn('deploy'));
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
    expect($$('.lp-commits li code').map((c) => c.textContent)).toEqual(['9c1d2e0', '5aa7b31']);
    expect(push).not.toHaveBeenCalled();
    await click($$('[role="dialog"][aria-label="Push to origin"] .int-mf button').find((b) => b.textContent === 'Push 2 commits'));
    expect(push).toHaveBeenCalledWith('meranti-site', 'main', 2);
  });

  it('Folder not found: banner with Relink and Unlink, stages disabled, no automatic search', async () => {
    await draw('/l/old-site');
    expect(text('[data-where]')).toBe('/l/old-site');
    expect(text('.lp-gone')).toContain('Folder not found.');
    expect(text('.lp-gone')).toContain('/Users/you/Developer/old-site');
    expect($$('.sp-stage').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    expect($('.lp-sum')).toBeNull();
  });

  it('filters .claude/worktrees and picks docs/PRD.md first in helpers', () => {
    expect(cleanFiles(['docs/PRD.md', '.claude/worktrees/a/docs/PRD.md', '.worktrees/x/a.ts', 'src/app.ts'])).toEqual([
      'docs/PRD.md',
      'src/app.ts',
    ]);
    expect(pickPrimarySpecDoc(['docs/other.md', 'docs/PRD.md', 'docs/spec.md'])).toBe('docs/PRD.md');
  });
});
