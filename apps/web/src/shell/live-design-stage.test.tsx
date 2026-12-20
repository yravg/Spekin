// @vitest-environment jsdom
// The Design stage of a real project with its style screens (card OD-A5): S28 references, S30 style
// and S14 design system, beside the frames. Nothing comes from the sample.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LiveProject } from '../data/live';
import { BLACK, BLUE, designMd, picked, reference, referencesWith, refused, styleWith, MB, TOKENS } from '../intake/fakes.testutil';
import { settle, stages } from '../planning/fakes.testutil';
import { learnPrompt } from '../style/style-prompts';
import { LiveDesignStage } from './LiveDesignStage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const yard: LiveProject = { id: 'p-1', name: 'Steel tonnage', idea: 'Track steel tonnage.', domain: 'control', createdAt: 1, stages: stages(), daysLeft: 0, tracked: true };

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

let at = '';
function Where() {
  const location = useLocation();
  at = location.pathname + location.search;
  return null;
}
const wait = () => act(settle);

async function draw(path: string, style = styleWith(), references = referencesWith()) {
  const page = <LiveDesignStage project={yard} chat={style.chat.chat} references={() => references.references} styles={() => style.style} />;
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/p/:project/:stage" element={page} />
          <Route path="/p/:project/design/system" element={page} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await wait();
  return { style, references };
}
const text = () => container.textContent ?? '';
const work = () => container.querySelector('section.sp-main')!;
const screen = () => work().getAttribute('data-screen');
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await wait();
};
const tab = (name: string) => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);
const choose = async (files: File[]) => {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await wait();
};
const token = (name: string) => container.querySelector('[data-token="' + name + '"]')!;
const named = (label: string) => container.querySelector('[aria-label="' + label + '"]');

describe('the Design tabs', () => {
  it('move between the frames, the references, the style and the design system', async () => {
    await draw('/p/p-1/design');
    expect(tab('Design frames')?.getAttribute('aria-selected')).toBe('true');
    expect(text()).toContain('No frames yet.');
    await click(tab('References'));
    expect([at, screen()]).toEqual(['/p/p-1/design?artifact=references', 'S28']);
    await click(tab('Style'));
    expect([at, screen()]).toEqual(['/p/p-1/design?artifact=style', 'S30']);
    await click(tab('Design system'));
    expect([at, screen()]).toEqual(['/p/p-1/design/system', 'S14']);
    await click(tab('Design frames'));
    expect(at).toBe('/p/p-1/design?artifact=frames');
  });
});

describe('the Design chat on the frames tab', () => {
  it('shows what was asked of a style run, not the prompt, and Send again sends the prompt itself', async () => {
    const style = styleWith();
    const prompt = learnPrompt(['references/a.png']);
    style.chat.change({ turns: [{ id: 'u', role: 'user', text: prompt, steps: [] }], problem: { kind: 'run-failed', title: 'The run failed', detail: 'Send it again.' } });
    await draw('/p/p-1/design', style);
    expect(container.querySelector('.sp-ub')?.textContent).toBe('Learn style from 1 reference');
    await click(button('Send again'));
    expect(style.chat.sent).toEqual([prompt]);
  });
});

describe('S28 removal and expiry (OD-A8)', () => {
  const two = () => referencesWith([reference('a.png', 'b-1', 12), reference('b.png', 'b-1', 1)]);
  const card = (name: string) => container.querySelector('[data-ref="references/' + name + '"]');
  const dialog = () => container.querySelector('[role="alertdialog"]');
  const ask = (name: string) => click(card(name)?.querySelector('button'));

  it('says how many days each reference is still kept', async () => {
    await draw('/p/p-1/design?artifact=references', styleWith(), two());
    expect(card('a.png')?.textContent).toContain('12 days left');
    expect(card('b.png')?.textContent).toContain('1 day left');
    expect(text()).toContain('kept 30 days');
  });

  it('asks first, with Cancel as the default; Cancel and Escape remove nothing', async () => {
    const { references } = await draw('/p/p-1/design?artifact=references', styleWith(), two());
    await ask('a.png');
    expect(dialog()?.textContent).toContain('a.png');
    expect(document.activeElement?.textContent).toBe('Cancel');
    await click(button('Cancel'));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(card('a.png')?.querySelector('button'));
    await ask('a.png');
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(dialog()).toBeNull();
    expect(references.server.removed).toEqual([]);
  });

  it('removes the reference after the confirmation', async () => {
    const { references } = await draw('/p/p-1/design?artifact=references', styleWith(), two());
    await ask('a.png');
    await click(button('Remove reference'));
    await wait();
    expect(references.server.removed).toEqual(['references/a.png']);
    expect(dialog()).toBeNull();
    expect(card('a.png')).toBeNull();
    expect(card('b.png')).toBeTruthy();
  });

  it('says why a reference was not removed and keeps it', async () => {
    const refs = referencesWith([reference('a.png')], { 'remove a.png': refused(502, 'the engine did not answer') });
    await draw('/p/p-1/design?artifact=references', styleWith(), refs);
    await ask('a.png');
    await click(button('Remove reference'));
    await wait();
    expect(work().querySelector('[role="alert"]')?.textContent).toContain('the engine did not answer');
    expect(card('a.png')).toBeTruthy();
  });
});

describe('S28 references', () => {
  it('lists the real files, adds the chosen ones and refuses a file that is too big', async () => {
    const { references } = await draw('/p/p-1/design?artifact=references', styleWith(), referencesWith([reference('old.png')]));
    expect(container.querySelector('img[src="/od/api/projects/p-1/raw/references/old.png"]')).toBeTruthy();
    expect(text()).toContain('10 MB each · 30 per batch');
    await choose([picked('a.png'), picked('huge.png', 11 * MB)]);
    expect(references.server.sent.map((r) => r.name)).toEqual(['a.png']);
    expect(container.querySelector('[data-upload="refused"]')?.textContent).toContain('huge.png is 11.0 MB; the limit is 10 MB per image.');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('huge.png');
    expect(container.querySelectorAll('img[src^="/od/api/projects/p-1/raw/"]')).toHaveLength(2);
    expect(text()).not.toMatch(/Meranti|REF-0/);
  });

  it('offers Retry on a file that did not arrive', async () => {
    const references = referencesWith([], { 'a.png': refused(502, 'the engine did not answer') });
    await draw('/p/p-1/design?artifact=references', styleWith(), references);
    await choose([picked('a.png')]);
    expect(text()).toContain('the engine did not answer');
    await click(button('Retry'));
    expect(references.server.sent).toHaveLength(2);
    expect(container.querySelector('[data-upload="added"]')).toBeTruthy();
  });

  it('adds nothing without consent', async () => {
    const { references } = await draw('/p/p-1/design?artifact=references');
    await click(container.querySelector('[role="checkbox"]'));
    expect(button('Choose files')?.disabled).toBe(true);
    await choose([picked('a.png')]);
    expect(references.server.sent).toEqual([]);
  });

  it('Learn style runs the agent on the references and opens the style', async () => {
    const { style } = await draw('/p/p-1/design?artifact=references', styleWith(), referencesWith([reference('a.png'), reference('b.png')]));
    await click(button('Learn style from 2 references'));
    expect(style.chat.sent).toEqual([learnPrompt(['references/a.png', 'references/b.png'])]);
    expect(style.chat.attached).toEqual([['references/a.png', 'references/b.png']]);
    expect(screen()).toBe('S30');
  });
});

describe('S30 style', () => {
  it('shows an empty state with the next action', async () => {
    await draw('/p/p-1/design?artifact=style');
    expect(text()).toContain('No style yet.');
    await click(button('Add references'));
    expect(screen()).toBe('S28');
  });

  it("shows the draft's tokens as Inferred; accepting one only adds it to the draft", async () => {
    const { style } = await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': designMd() }), referencesWith([reference('a.png')]));
    expect(token('color.primary').textContent).toContain('Inferred');
    expect(token('color.primary').textContent).toContain(BLUE);
    expect(text()).toContain('Accepting adds a token to the draft only: no revision, and nothing is in the spec until you accept the whole draft.');
    const add = named('Accept font.body to draft');
    expect(add?.textContent).toBe('Accept to draft');
    expect(add?.getAttribute('data-does')).toBe('Adds this token to the style draft only: no revision, and nothing is in the spec until you accept the whole draft');
    await click(add);
    expect(style.server.requests).toEqual([]);
    expect(style.server.accepted()).toBeNull();
    expect(token('font.body').textContent).toContain('Accepted');
    expect(token('font.body').textContent).toContain('in the draft');
    expect(named('Accept font.body to draft')).toBeNull();
    expect(token('color.primary').textContent).toContain('Inferred');
    expect(text()).not.toContain('Accepted r');
    expect(button('Accept whole draft')).toBeTruthy();
  });

  it('dismissing a token leaves it out of the draft and makes no revision', async () => {
    const { style } = await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': designMd() }));
    await click(named('Dismiss color.primary'));
    expect(work().querySelector('[data-token="color.primary"]')).toBeNull();
    expect(style.server.requests).toEqual([]);
    // The DESIGN.md tab is the same draft.
    await click(button('DESIGN.md'));
    expect(text()).not.toContain('color.primary');
    expect(text()).toContain('font.body');
  });

  it('marks an accepted token in the token table of the DESIGN.md tab', async () => {
    await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': designMd() }));
    await click(named('Accept font.body to draft'));
    await click(button('DESIGN.md'));
    const rows = [...work().querySelectorAll('tr')].map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));
    expect(rows.map((cells) => [cells[0], cells.at(-1)])).toEqual([
      ['Token', 'State'],
      ['color.primary', 'Inferred'],
      ['font.body', 'Accepted'],
    ]);
  });

  it('records one revision on Accept whole draft', async () => {
    const { style } = await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': designMd() }));
    await click(named('Accept font.body to draft'));
    await click(button('Accept whole draft'));
    expect(style.server.requests).toEqual([{ base: 0, draft: designMd() }]);
    expect(token('color.primary').textContent).toContain('Accepted');
    expect(text()).toContain('Accepted r1');
    expect(token('font.body').textContent).not.toContain('in the draft');
    expect(button('Accept whole draft')).toBeUndefined();
  });

  it('offers a conflict both choices and keeps the confirmed value unless the inferred one is proposed', async () => {
    const style = styleWith({ 'DESIGN.md': designMd() });
    await style.server.server.accept('p-1', { base: 0, draft: designMd() });
    style.engine.put('DESIGN.md', designMd([['color.primary', BLACK], TOKENS[1]!]));
    await draw('/p/p-1/design?artifact=style', style);
    expect(token('color.primary').textContent).toContain('Conflict');
    expect(token('color.primary').textContent).toContain('accepted: ' + BLUE);
    // An open conflict is a difference to decide, though a whole accept would change nothing.
    expect(text()).toContain('Draft changed since r1');
    expect(button('Accept whole draft')).toBeUndefined();
    await click(tab('Design system'));
    expect(text()).toContain('The draft differs from r1.');
    await click(tab('Style'));
    await click(named('Keep confirmed color.primary'));
    expect(text()).toContain('Accepted r1');
    expect(token('color.primary').textContent).toContain('confirmed r1 kept');
    expect(token('color.primary').querySelector('code')?.textContent).toBe(BLUE);
    expect(button('Accept whole draft')).toBeUndefined();
    await act(async () => {
      style.engine.put('DESIGN.md', designMd([['color.primary', '#' + '222222'], TOKENS[1]!]));
      await style.style.refresh();
    });
    await click(named('Propose the inferred one for color.primary'));
    expect(token('color.primary').textContent).toContain('replaces ' + BLUE);
    expect(style.server.requests).toHaveLength(1);
    expect(button('Accept whole draft')).toBeTruthy();
  });

  it('draws a swatch for a colour only', async () => {
    await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': designMd() }));
    expect(token('color.primary').querySelector('.sw')).toBeTruthy();
    expect(token('font.body').querySelector('.sw')).toBeNull();
  });

  it('shows the DESIGN.md text with its markup as words', async () => {
    await draw('/p/p-1/design?artifact=style', styleWith({ 'DESIGN.md': '---\nname: x\n---\n' + designMd() + '\n<img src=x onerror=alert(1)>\n' }));
    await click(button('DESIGN.md'));
    expect(work().querySelector('table')).toBeTruthy();
    expect(work().querySelector('img')).toBeNull();
    expect(text()).toContain('<img src=x onerror=alert(1)>');
    expect(text()).not.toContain('name: x');
  });

  it('cannot accept while a run is going', async () => {
    const style = styleWith({ 'DESIGN.md': designMd() });
    style.chat.change({ run: { phase: 'working', runId: 'r', startedAt: 1, step: '', agentName: 'Claude Code', tokens: 0 } });
    await draw('/p/p-1/design?artifact=style', style);
    expect(button('Accept whole draft')?.disabled).toBe(true);
    for (const choice of token('font.body').querySelectorAll('button')) expect(choice.disabled).toBe(true);
  });
});

describe('S14 design system', () => {
  it('says there is none yet', async () => {
    await draw('/p/p-1/design/system');
    expect(text()).toContain('No design system yet.');
  });

  it('shows a draft marked as a draft', async () => {
    await draw('/p/p-1/design/system', styleWith({ 'DESIGN.md': designMd() }));
    expect(work().querySelector('[data-design="draft"]')?.textContent).toContain('Draft — not accepted');
    expect(text()).toContain(BLUE);
    expect(text()).toContain('Design runs do not follow a draft.');
  });

  it('lists the tokens of the revision only, whatever was chosen in the draft', async () => {
    const style = styleWith({ 'DESIGN.md': designMd([['color.primary', BLUE]]) });
    await style.server.server.accept('p-1', { base: 0, draft: designMd([['color.primary', BLUE]]) });
    style.engine.put('DESIGN.md', designMd([['color.primary', BLACK], TOKENS[1]!]));
    await style.server.server.choose('p-1', { draft: designMd([['color.primary', BLACK], TOKENS[1]!]), token: 'color.primary', choice: 'accept' });
    await style.server.server.choose('p-1', { draft: designMd([['color.primary', BLACK], TOKENS[1]!]), token: 'font.body', choice: 'accept' });
    await draw('/p/p-1/design/system', style);
    expect(work().querySelectorAll('[data-token]')).toHaveLength(1);
    expect(token('color.primary').querySelector('code')?.textContent).toBe(BLUE);
    expect(text()).toContain('The draft differs from r1.');
  });

  it('shows the accepted revision, and says when the draft has moved on', async () => {
    const style = styleWith({ 'DESIGN.md': designMd() });
    await style.server.server.accept('p-1', { base: 0, draft: designMd() });
    await draw('/p/p-1/design/system', style);
    expect(work().querySelector('[data-design="accepted"]')?.textContent).toContain('Accepted r1');
    expect(text()).toContain('Design runs follow r1.');
    await act(async () => {
      style.engine.put('DESIGN.md', designMd([['color.primary', BLACK]]));
      await style.style.refresh();
    });
    expect(text()).toContain('The draft differs from r1.');
    // The accepted text is still the one shown.
    expect(work().textContent).toContain(BLUE);
    expect(work().textContent).not.toContain(BLACK);
  });
});
