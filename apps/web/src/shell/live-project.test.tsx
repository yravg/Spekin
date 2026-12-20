// @vitest-environment jsdom
// S35 for a real project (card OD-A2): its own name and eight stages, honest empty states.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatState, LiveChat } from '../data/chat';
import type { LiveOpened, LiveProject, LiveProjects } from '../data/live';
import type { OdClient } from '../data/od';
import type { OdRunClient } from '../data/od-run';
import { planningWith } from '../planning/fakes.testutil';
import { isLiveProject, LiveProjectShell, type LiveView } from './LiveProjectShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDS = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'] as const;
const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const yard: LiveProject = {
  id: 'p-1',
  name: 'Steel tonnage',
  idea: 'Track steel tonnage against budget for every package.',
  domain: 'control',
  createdAt: 1,
  stages: IDS.map((id, i) => ({ id, n: '0' + (i + 1), name: NAMES[i]!, st: 'ring', text: 'Not started' })),
  daysLeft: 0,
  tracked: true,
};
const ready: LiveOpened = { state: 'ready', project: yard, usage: { used: 0, reserved: 0, pending: 0, committed: 0, cap: 5000, left: 5000, severity: 'calm' } };
const engine: OdClient = {
  health: async () => ({ ok: true, version: '0.27.3' }),
  version: async () => ({ version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' }),
  agents: async () => [{ id: 'claude', name: 'Claude Code', bin: 'claude', available: true }],
};

function fake(answers: LiveOpened[]) {
  const projects: LiveProjects = {
    list: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    restore: vi.fn(async () => {}),
    open: vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0]!)),
  };
  return projects;
}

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

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

let at = '';
function Where() {
  at = useLocation().pathname;
  return null;
}

function fakeChat() {
  let state: ChatState = { at: 'ready', failure: null, turns: [], run: null, problem: null, frames: [], takes: [], framesProblem: null, agent: null, usage: null };
  const listeners = new Set<() => void>();
  const chat: LiveChat = {
    state: () => state,
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    load: vi.fn(async () => {}),
    checkAgent: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    send: vi.fn(async () => true),
    stop: vi.fn(async () => {}),
  };
  const change = (patch: Partial<ChatState>) =>
    act(async () => {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    });
  return { chat, change };
}
const noChoices = { agentChoice: async () => null, chooseAgent: async () => {} };

async function draw(
  path: string,
  projects: LiveProjects,
  chats: (id: string) => LiveChat = (() => {
    const { chat } = fakeChat();
    return () => chat;
  })(),
  client: OdClient = engine,
  choices: Pick<OdRunClient, 'agentChoice' | 'chooseAgent'> = noChoices,
  planningStages?: LiveProject['stages'],
) {
  const planning = planningWith({}, undefined, planningStages).planning;
  const page = (view: LiveView) => <LiveProjectShell view={view} projects={projects} engine={client} chats={chats} choices={choices} plannings={() => planning} />;
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/" element={<p>home</p>} />
          <Route path="/p/:project/usage" element={page('usage')} />
          <Route path="/p/:project/:stage" element={page('stage')} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

const text = () => container.textContent ?? '';
const stageButtons = () => [...container.querySelectorAll('button.sp-stage')];
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const NO_SAMPLE = /Meranti|Variance|Rina|Inc\. 2|r14|Saved 12|1 designing/;

describe('S35 live project (OD-A2)', () => {
  it('is used for every project id but the sample, and only in api mode', () => {
    expect(isLiveProject('api', 'p-1')).toBe(true);
    expect(isLiveProject('api', 'meranti-yard')).toBe(false);
    expect(isLiveProject('sample', 'p-1')).toBe(false);
  });

  it('shows the real name and the eight stages, all not started, Planning current', async () => {
    const projects = fake([ready]);
    await draw('/p/p-1/planning', projects);
    expect(projects.open).toHaveBeenCalledWith('p-1');
    // Item 91: the native project opens in the shared stage layout, Planning is S65.
    expect(container.querySelector('[data-screen="S65"][data-source="native"]')).not.toBeNull();
    expect(container.querySelector('.sp-proj b')?.textContent).toBe('Steel tonnage');
    expect(stageButtons().map((b) => b.querySelector('.nm')?.textContent)).toEqual(NAMES.map((n, i) => '0' + (i + 1) + n));
    expect(stageButtons().map((b) => b.querySelector('.ss')?.textContent)).toEqual(Array(8).fill('Not started'));
    expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-stage')).toBe('planning');
    expect(text()).toContain(yard.idea);
    expect(button('Start planning')).toBeTruthy();
    expect(text()).not.toMatch(NO_SAMPLE);
  });

  it('switches stages in place, showing S60 contracts and S63 interview', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ contracts: [], evidence: [], matrix: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await draw('/p/p-1/planning', fake([ready]));
    await click(stageButtons()[3]);
    expect(at).toBe('/p/p-1/frontend');
    expect(container.querySelector('.rea-h h2')?.textContent).toBe('04 Frontend');
    // Audit F-01: never "Planning comes first".
    expect(text()).not.toContain('Planning comes first');
    expect(text()).toContain('No Frontend contracts yet');
    await click(button('Open Specification'));
    expect(at).toBe('/p/p-1/spec');
    await click(stageButtons()[0]);
    expect(at).toBe('/p/p-1/planning');
  });

  it('Readiness banner does not claim Missing when the stage is already met', async () => {
    const met = yard.stages.map((s) =>
      s.id === 'frontend' ? { ...s, st: 'ok' as const, text: '2 of 2 met' } : s,
    );
    const opened: LiveOpened = { ...ready, project: { ...yard, stages: met } };
    await draw('/p/p-1/frontend', fake([opened]), undefined, undefined, undefined, met);
    await click(button('Readiness'));
    expect(text()).toContain('Frontend readiness: 2 of 2 met.');
    expect(text()).toContain('Nothing missing for this stage.');
    expect(text()).not.toContain('Missing: frontend build contracts');
  });

  it('says nothing is saved in Spekin for a project with no contracts yet (S60 / audit F-03)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ contracts: [], evidence: [], matrix: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const bare: LiveOpened = { ...ready, project: { ...yard, idea: '' } } as LiveOpened;
    await draw('/p/p-1/frontend', fake([bare]));
    expect(text()).toContain('Nothing saved in Spekin yet: plan it, or link its folder.');
  });

  it('on Backend with only Frontend tickets, points to Open tickets instead of pretending nothing is saved', async () => {
    const body = {
      contracts: [
        {
          id: 'C-02',
          title: 'Users',
          changed_at: 1,
          stage: 'frontend',
          ticket_id: 'T-02',
          checks: [{ name: 'Renders the users list', kind: 'harness', owner: 'ui' }],
        },
      ],
      evidence: [],
      matrix: [{ contract: 'C-02', check: 'Renders the users list', status: 'not_run' }],
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })));
    await draw('/p/p-1/backend', fake([ready]));
    expect(text()).toContain('No Backend contracts yet');
    expect(text()).toContain('Tickets for this project were assigned to other stages');
    expect(text()).not.toContain('Nothing saved in Spekin yet');
    const emptyOpen = [...container.querySelectorAll('.rea-scard button')].find((b) => b.textContent === 'Open tickets');
    expect(emptyOpen).toBeTruthy();
    await click(emptyOpen!);
    expect(at).toBe('/p/p-1/planning');
  });

  it('draws the S35 header: Cmd+K, increment, spec revision and the EN/ID switch (audit F-19)', async () => {
    await draw('/p/p-1/frontend', fake([ready]));
    const top = container.querySelector('.sp-top')!;
    expect(top.querySelector('.sp-proj kbd')?.textContent).toBe('⌘K');
    const chips = [...top.querySelectorAll('.sp-chip')].map((c) => c.textContent);
    // Item 91 F721 / F717: the source badge, the folder chip and the branch chip come first, as on every project.
    expect(chips).toEqual(['Native · live', 'No folder linked', 'No git', 'IncrementFirst version', 'Specnot accepted']);
    await click([...top.querySelectorAll('.sp-chip')][4]);
    expect(at).toBe('/p/p-1/spec');
    await click(stageButtons()[3]);
    await click([...top.querySelectorAll('.sp-lang button')].find((b) => b.textContent === 'ID'));
    expect(stageButtons().map((b) => b.querySelector('.nm')?.textContent)[0]).toBe('01Perencanaan');
    expect(top.querySelector('.sp-save')?.textContent).toBe('Tersimpan di komputer ini');
    await click([...top.querySelectorAll('.sp-lang button')].find((b) => b.textContent === 'EN'));
    expect(stageButtons().map((b) => b.querySelector('.nm')?.textContent)[0]).toBe('01Planning');
  });

  it('draws the chat and the frames on Design, and the meter follows the credits of each run', async () => {
    const chat = fakeChat();
    // Aside review (14 Dec): the frames are Design's older view at ?artifact=frames; the stage bar opens the shared view.
    await draw('/p/p-1/design?artifact=frames', fake([ready]), () => chat.chat);
    expect(container.querySelector('aside.sp-chat textarea')).not.toBeNull();
    expect(container.querySelector('.sp-cv')?.textContent).toContain('No frames yet');
    // Audit F-20: no credit bar until hosted credits apply.
    expect(container.querySelector('.sp-meter')?.textContent).toBe('Usage');
    expect(container.querySelector('.sp-meter i')).toBeNull();
    await chat.change({ usage: { used: 15, reserved: 0, pending: 0, committed: 15, cap: 5000, left: 4985, severity: 'calm' } });
    expect(container.querySelector('.sp-meter')?.textContent).toContain('15 of 5,000');
    expect(text()).not.toMatch(NO_SAMPLE);
  });

  it('opens Design from the stage bar in the shared stage view, with the older views as tabs', async () => {
    await draw('/p/p-1/design', fake([ready]));
    expect(container.querySelector('[data-source="native"]')?.getAttribute('data-screen')).toBe('S67');
    expect([...container.querySelectorAll('.spk-older-tab')].map((t) => t.textContent)).toEqual(['Design frames', 'References', 'Style', 'Design system']);
  });

  it("shows the tokens of the agent's runs in the meter and on usage, billed by the agent's plan (OD-A3b)", async () => {
    const chat = fakeChat();
    await draw('/p/p-1/design', fake([ready]), () => chat.chat);
    const meter = () => container.querySelector('.sp-meter')?.textContent ?? '';
    expect(meter()).not.toContain('tokens');
    const usage = { used: 0, reserved: 0, pending: 0, committed: 0, cap: 5000, left: 5000, severity: 'calm' as const, outside: { runs: 2, input_tokens: 32, output_tokens: 17_496 } };
    await chat.change({ usage });
    expect(meter()).not.toContain('Credits');
    expect(meter()).not.toContain('5,000');
    expect(meter()).toContain('17,528 tokens');
    expect(meter()).toContain("billed by your agent's plan");

    await click(container.querySelector('.sp-meter'));
    expect(at).toBe('/p/p-1/usage');
    const card = () => container.querySelector('[data-feature="F299"]')?.textContent ?? '';
    expect(card()).toContain('Runs2');
    expect(card()).toContain('Tokens in / out32 / 17,496');
    expect(card()).toContain('Spekin credits usednone');
    expect(card()).toContain("Billed by your agent's plan");
    expect(card()).not.toContain('holds up to');

    await chat.change({ usage: { ...usage, outside: { runs: 1, input_tokens: 0, output_tokens: 0 } } });
    expect(card()).toContain('Tokens in / outnot reported');
  });

  it('lets the user pick the agent that runs, claude until then', async () => {
    const chat = fakeChat();
    const choices = { agentChoice: vi.fn(async () => null), chooseAgent: vi.fn(async () => {}) };
    const two: OdClient = {
      ...engine,
      agents: async () => [
        { id: 'claude', name: 'Claude Code', bin: 'claude', available: true },
        { id: 'codex', name: 'Codex CLI', bin: 'codex', available: true },
        { id: 'qwen', name: 'Qwen', bin: 'qwen', available: false },
      ],
    };
    await draw('/p/p-1/usage', fake([ready]), () => chat.chat, two, choices);
    const radio = (id: string) => container.querySelector<HTMLButtonElement>('[data-agent="' + id + '"] [role="radio"]');
    expect(radio('claude')?.getAttribute('aria-checked')).toBe('true');
    expect(radio('codex')?.getAttribute('aria-checked')).toBe('false');
    expect(radio('qwen')?.disabled).toBe(true);
    await click(radio('codex'));
    expect(choices.chooseAgent).toHaveBeenCalledWith('codex');
    expect(radio('codex')?.getAttribute('aria-checked')).toBe('true');
    expect(chat.chat.checkAgent).toHaveBeenCalled();
  });

  it("shows the engine's agents and the real ledger on the usage view", async () => {
    await draw('/p/p-1/usage', fake([ready]));
    expect(container.querySelector('[data-screen="S36"]')).not.toBeNull();
    expect(container.querySelector('[data-agent="claude"]')).not.toBeNull();
    expect(text()).toContain("No Spekin credits used: runs here are billed by your own agent's plan.");
    expect(text()).not.toMatch(NO_SAMPLE);
  });

  it('fails safely for an unknown stage or project', async () => {
    await draw('/p/p-1/nonsense', fake([ready]));
    expect(text()).toContain('This page does not exist');
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw('/p/nope/planning', fake([{ state: 'missing' }]));
    expect(text()).toContain('This page does not exist');
  });

  it('says a deleted project is deleted and restores it', async () => {
    const projects = fake([{ state: 'deleted', project: { ...yard, daysLeft: 30 } }, ready]);
    await draw('/p/p-1/planning', projects);
    expect(text()).toContain('Steel tonnage is in Recently deleted');
    expect(stageButtons()).toHaveLength(0);
    await click(button('Restore project'));
    expect(projects.restore).toHaveBeenCalledWith('p-1');
    expect(stageButtons()).toHaveLength(8);
  });

  it('says what did not answer and tries again', async () => {
    const projects = fake([ready]);
    const open = projects.open;
    let fail = true;
    projects.open = vi.fn(async (id) => (fail ? Promise.reject(new Error('cannot reach the API')) : open(id)));
    await draw('/p/p-1/planning', projects);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('cannot reach the API');
    fail = false;
    await click(button('Try again'));
    expect(stageButtons()).toHaveLength(8);
  });
});
