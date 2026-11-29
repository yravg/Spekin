// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { INTAKE_COMPOSER, INTAKE_DELETED, INTAKE_NEW, INTAKE_PROJECTS } from '@spekin/sample';
import { ProjectsHome, SwitchPalette, CreateProjectModal } from './ProjectsHome';

const noop = () => {};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// R-ONB-1: exactly four domain options. The create dialog, the first-run cards and the Home chips share them.
const DOMAINS = ['Dashboard', 'Engineering', 'Project control', 'Finance and stock'];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

async function mount(initialView: 'home' | 'first') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <ProjectsHome initialView={initialView} />
      </MemoryRouter>,
    );
  });
  return container;
}

async function click(el: Element | undefined) {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    (el as HTMLElement).click();
  });
}

const all = (el: Element, selector: string) => Array.from(el.querySelectorAll(selector));
const labels = (els: Element[]) => els.map((e) => (e.querySelector('b') ?? e).textContent);
const checkedDomain = (el: Element) => el.querySelector('[role="dialog"] [role="radio"][aria-checked="true"] b')?.textContent;

function renderAt(path: string, initialView?: 'home' | 'all' | 'first' | 'restore') {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<ProjectsHome initialView={initialView ?? 'home'} />} />
        <Route path="/projects" element={<ProjectsHome initialView="all" />} />
        <Route path="/welcome" element={<ProjectsHome initialView="first" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('S27 Projects home (IMP-05)', () => {
  it('renders Home at "/" with hero composer, starting chips and first 4 recent projects', () => {
    const html = renderAt('/');
    expect(html).toContain('data-screen="S27"');
    expect(html).toContain('Describe what you want to build');
    expect(html).toContain(INTAKE_COMPOSER.text);
    expect(html).toContain('View all ' + INTAKE_PROJECTS.length);
    for (const p of INTAKE_PROJECTS.slice(0, 4)) expect(html).toContain(p.name);
    expect(html).toContain('Recently deleted');
  });

  it('renders All projects at "/projects" with all 7 projects, filter tabs and stage marks legend', () => {
    const html = renderAt('/projects');
    expect(html).toContain('All projects');
    expect(html).toContain(INTAKE_PROJECTS.length + ' projects, newest opened first');
    for (const p of INTAKE_PROJECTS) expect(html).toContain(p.name);
    expect(html).toContain('Stage marks');
  });

  it('renders First run at "/welcome" with the four domain cards, 0 cr meter and Connect marked data-later', () => {
    const html = renderAt('/welcome');
    expect(html).toContain('Start your first project');
    for (const d of DOMAINS) expect(html).toContain(d);
    expect(html).not.toContain('Describe an idea');
    expect(html).not.toContain('Add reference screenshots');
    expect(html).not.toContain('Bring an existing spec');
    expect(html).toContain('Open sample');
    expect(html.match(/data-later=/g)?.length).toBe(1);
  });

  it('renders Restore state with 30-day restore banner and Kenari Fleet marked deleted', () => {
    const html = renderAt('/', 'restore');
    expect(INTAKE_DELETED.days).toBe(30);
    expect(html).toContain('Kenari Fleet was deleted in another session');
    expect(html).toContain('Restore project');
    expect(html).toContain('Deleted ' + INTAKE_DELETED.at);
  });

  it('renders Switch project palette and Create project modal with sample data', () => {
    const pal = renderToStaticMarkup(
      <SwitchPalette
        projects={INTAKE_PROJECTS}
        selectedIndex={1}
        renamingIndex={2}
        renameValue="Bakau Permits renewals"
        onSelect={noop}
        onStartRename={noop}
        onRenameChange={noop}
        onNewProject={noop}
        onClose={noop}
      />,
    );
    expect(pal).toContain('role="dialog"');
    expect(pal).toContain('Switch project');
    expect(pal).toContain('Bakau Permits renewals');

    const mod = renderToStaticMarkup(
      <CreateProjectModal
        idea={INTAKE_NEW.idea}
        domain="control"
        uiLang="en"
        onDomain={noop}
        onUiLang={noop}
        onClose={noop}
        onCreate={noop}
      />,
    );
    expect(mod).toContain('New project');
    expect(mod).toContain('What is it for?');
    expect(mod).toContain('Dashboard');
    expect(mod).toContain('Engineering');
    expect(mod).toContain('Project control');
    expect(mod).toContain('Finance and stock');
    expect(mod).toContain(INTAKE_NEW.idea);
    expect(mod).toContain('The name comes from your pitch; change it any time.');
    expect(mod).toContain('Bahasa Indonesia');
    expect(mod).toContain('Create project');
  });

  it('offers the same four domains in the create dialog, the first-run cards and the Home chips (C-01)', async () => {
    const first = await mount('first');
    const cards = all(first, '.int-sc');
    expect(labels(cards)).toEqual(DOMAINS);
    await click(cards[0]);
    expect(labels(all(first, '[role="dialog"] [role="radio"]'))).toEqual(DOMAINS);
    await act(async () => root?.unmount());
    first.remove();

    const home = await mount('home');
    const chips = all(home, '.int-chip');
    expect(chips.map((c) => c.textContent)).toEqual(DOMAINS);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
  });

  it.each(DOMAINS.map((d, i) => [d, i] as const))(
    'opens Create with %s already chosen from its first-run card (F132)',
    async (domain, i) => {
      const el = await mount('first');
      await click(all(el, '.int-sc')[i]);
      expect(checkedDomain(el)).toBe(domain);
    },
  );

  it('keeps the domain picked on a Home chip when Create opens (F123, F130)', async () => {
    const el = await mount('home');
    await click(all(el, '.int-chip')[3]);
    expect(all(el, '.int-chip').map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true']);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
    });
    const newProject = all(el, '[role="dialog"] button').find((b) => b.textContent?.includes('New project'));
    await click(newProject);
    expect(checkedDomain(el)).toBe('Finance and stock');
  });
});
