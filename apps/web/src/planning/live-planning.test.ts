// One live project's planning artifacts (card OD-A7): drafts from the engine, revisions from the server.
import { describe, expect, it } from 'vitest';
import { draftState } from './live-planning';
import { FOUR, planningWith, settle } from './fakes.testutil';
import { startPrompt } from './live-prompts';

const start = startPrompt({ idea: 'Track steel tonnage against budget.', domain: null });
const running = { phase: 'working' as const, runId: 'r', startedAt: 1, step: '', agentName: 'Claude Code', tokens: 0 };

describe('live planning (OD-A7)', () => {
  it('reads the four drafts, ignores other files and reports them to the server', async () => {
    const { planning, engine, server } = planningWith({ ...FOUR, 'index.html': '<p></p>', 'notes.md': 'x' });
    await planning.load();
    const state = planning.state();
    expect(state.at).toBe('ready');
    expect(state.drafts.pitch?.text).toBe(FOUR['pitch.md']);
    expect(engine.reads.sort()).toEqual(['decisions.md', 'interview.md', 'pitch.md', 'spec.md']);
    expect(server.reports.at(-1)).toEqual({ running: false, drafts: ['interview', 'decisions', 'pitch', 'spec'] });
    expect(state.stages?.[0]?.text).toBe('Ready for review');
    expect(draftState(state, 'pitch')).toBe('draft');
    expect(server.accepted).toEqual([]);
  });

  it('a start is a planning run: the prompt goes to the chat and the stage is in progress until it ends', async () => {
    let end: (sent: boolean) => void = () => {};
    const made = planningWith({}, () => new Promise<boolean>((resolve) => (end = resolve)));
    const { planning, chat, engine, server } = made;
    await planning.load();
    expect(draftState(planning.state(), 'pitch')).toBe('missing');
    const done = planning.start(start);
    await settle();
    expect(chat.sent).toEqual([start]);
    expect(planning.state().running).toBe(true);
    expect(server.reports.at(-1)).toEqual({ running: true, drafts: [] });

    // A file written during the run shows before it ends.
    engine.put('interview.md', FOUR['interview.md']);
    chat.change({ turns: [{ id: 'u', role: 'user', text: start, steps: [] }], run: { ...running, step: 'Write interview.md' } });
    await settle();
    expect(planning.state().drafts.interview?.text).toBe(FOUR['interview.md']);

    for (const [name, text] of Object.entries(FOUR)) engine.put(name, text);
    chat.change({ run: null });
    end(true);
    expect(await done).toBe(true);
    await settle();
    expect(planning.state().running).toBe(false);
    expect(server.reports.at(-1)).toEqual({ running: false, drafts: ['interview', 'decisions', 'pitch', 'spec'] });
  });

  it('reads again when a run ends while the first read is still going', async () => {
    const { planning, chat, engine, server } = planningWith();
    chat.change({ turns: [{ id: 'u', role: 'user', text: start, steps: [] }], run: running });
    const report = server.server.report;
    let first = true;
    server.server.report = async (id, body) => {
      const view = await report(id, body);
      if (first) {
        first = false;
        for (const [name, text] of Object.entries(FOUR)) engine.put(name, text);
        chat.change({ run: null });
      }
      return view;
    };
    await planning.load();
    await settle();
    expect(server.reports.at(-1)).toEqual({ running: false, drafts: ['interview', 'decisions', 'pitch', 'spec'] });
    expect(planning.state().drafts.spec).toBeDefined();
  });

  it('knows a planning run joined after a reload, and that a design run is not one', async () => {
    const { planning, chat, server } = planningWith();
    chat.change({ turns: [{ id: 'u', role: 'user', text: start, steps: [] }], run: running });
    await planning.load();
    expect(planning.state().running).toBe(true);
    chat.change({ turns: [{ id: 'u2', role: 'user', text: 'Draw a screen', steps: [] }] });
    await settle();
    expect(planning.state().running).toBe(false);
    expect(server.reports.at(-1)?.running).toBe(false);
  });

  it('leaves a design run alone between its start and its end', async () => {
    const { planning, chat, server } = planningWith();
    await planning.load();
    const turns = [{ id: 'u', role: 'user' as const, text: 'Draw a screen', steps: [] }];
    chat.change({ turns, run: running });
    await settle();
    const before = server.reports.length;
    chat.change({ run: { ...running, step: 'Write index.html' } });
    chat.change({ turns: [...turns, { id: 'a', role: 'assistant', text: 'x', steps: ['Write index.html'], status: 'failed' }] });
    await settle();
    expect(server.reports.length).toBe(before);
    chat.change({ run: null });
    await settle();
    expect(server.reports.length).toBe(before + 1);
  });

  it('accepts only when asked, then says when the draft changed, and accepts that as the next revision', async () => {
    const { planning, engine, chat, server } = planningWith(FOUR);
    await planning.load();
    expect(await planning.accept('pitch')).toBe(true);
    expect(server.accepted).toEqual([{ artifact: 'pitch', n: 1, content: FOUR['pitch.md'] }]);
    expect(draftState(planning.state(), 'pitch')).toBe('accepted');
    expect(draftState(planning.state(), 'spec')).toBe('draft');

    engine.put('pitch.md', '# Pitch\n\nShorter.\n');
    chat.change({ run: running });
    chat.change({ run: null });
    await settle();
    expect(draftState(planning.state(), 'pitch')).toBe('changed');
    await planning.accept('pitch');
    expect(server.accepted[0]).toMatchObject({ n: 2, content: '# Pitch\n\nShorter.\n' });
  });

  it('does not accept during a planning run, or a draft that is not there', async () => {
    const { planning, chat, server } = planningWith({ 'pitch.md': 'p' });
    await planning.load();
    expect(await planning.accept('spec')).toBe(false);
    chat.change({ turns: [{ id: 'u', role: 'user', text: start, steps: [] }], run: running });
    await settle();
    expect(await planning.accept('pitch')).toBe(false);
    expect(server.accepted).toEqual([]);
  });

  it('says why an accept was refused and reads the revisions again', async () => {
    const { planning, server } = planningWith(FOUR);
    await planning.load();
    server.accepted.push({ artifact: 'pitch', n: 1, content: 'from another window' });
    expect(await planning.accept('pitch')).toBe(false);
    expect(planning.state().problem).toContain('the artifact moved on');
    expect(planning.state().accepted.pitch?.n).toBe(1);
  });

  it('keeps edited answers across screens, drops them after a good update and keeps them after a failed one', async () => {
    let ok = false;
    const made = planningWith(FOUR, async () => {
      made.chat.change({ problem: ok ? null : { kind: 'run-failed', title: 'The run failed', detail: 'x' } });
      return true;
    });
    const { planning, chat } = made;
    await planning.load();
    planning.setAnswer('Q1', 'The yard manager.', 'The planner.');
    expect(planning.state().edits).toEqual({ Q1: 'The yard manager.' });
    planning.setAnswer('Q1', 'The planner.', 'The planner.');
    expect(planning.state().edits).toEqual({});
    planning.setAnswer('Q1', 'The yard manager.', 'The planner.');
    await planning.start('x', { clearEdits: true });
    expect(planning.state().edits).toEqual({ Q1: 'The yard manager.' });
    ok = true;
    chat.change({ problem: null });
    await planning.start('x', { clearEdits: true });
    expect(planning.state().edits).toEqual({});
  });

  it('says what could not be read and reads again on the next load', async () => {
    const { planning, server } = planningWith(FOUR);
    const view = server.server.view;
    server.server.view = async () => {
      throw new Error('cannot reach the API');
    };
    await planning.load();
    expect(planning.state().at).toBe('failed');
    expect(planning.state().failure).toContain('cannot reach the API');
    server.server.view = view;
    await planning.load();
    expect(planning.state().at).toBe('ready');
  });

  it('re-fetches stages on a later load after Accept (no full page reload)', async () => {
    const { planning, server, engine } = planningWith(FOUR);
    await planning.load();
    expect(planning.state().at).toBe('ready');
    expect(planning.state().stages?.[0]?.text).toBe('Ready for review');
    const reportsAfterFirst = server.reports.length;

    // Simulate server stages advancing after Spec accept: clear drafts then report again.
    for (const name of Object.keys(FOUR)) engine.put(name, '');
    // Empty files are skipped by readDrafts; next refresh reports drafts: [] → "Not started".
    await planning.load();
    await settle();
    expect(server.reports.length).toBeGreaterThan(reportsAfterFirst);
    expect(server.reports.at(-1)).toEqual({ running: false, drafts: [] });
    expect(planning.state().stages?.[0]?.text).toBe('Not started');

    // And refresh() is the same uncached path callers can use after Accept.
    for (const [name, text] of Object.entries(FOUR)) engine.put(name, text);
    await planning.refresh();
    await settle();
    expect(planning.state().stages?.[0]?.text).toBe('Ready for review');
  });
});
