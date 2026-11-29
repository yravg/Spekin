// OD-A5, S30 and S14: the DESIGN.md draft in the engine, its token states from the server, and a
// person's Accept. A run accepts nothing.
import { describe, expect, it } from 'vitest';
import { BLACK, designMd, styleWith } from '../intake/fakes.testutil';
import { settle } from '../planning/fakes.testutil';
import { learnPrompt } from './style-prompts';

const running = { phase: 'working' as const, runId: 'r', startedAt: 1, step: '', agentName: 'Claude Code', tokens: 0 };

describe('live style (OD-A5)', () => {
  it('reads the draft and the states the server gives its tokens', async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd(), 'index.html': '<p></p>' });
    await style.load();
    const state = style.state();
    expect(state.at).toBe('ready');
    expect(state.draft?.text).toBe(designMd());
    expect(state.view?.tokens.map((t) => t.state)).toEqual(['inferred', 'inferred']);
    expect(server.requests).toEqual([]);
  });

  it('learning is a style run with the images attached; the draft shows while it runs and nothing is accepted', async () => {
    let end: (sent: boolean) => void = () => {};
    const made = styleWith({}, () => new Promise<boolean>((resolve) => (end = resolve)));
    const { style, chat, engine, server } = made;
    await style.load();
    expect(style.state().draft).toBeNull();
    const done = style.learn(['references/a.png']);
    await settle();
    expect(chat.sent).toEqual([learnPrompt(['references/a.png'])]);
    expect(chat.attached).toEqual([['references/a.png']]);
    expect(style.state().running).toBe(true);
    engine.put('DESIGN.md', designMd());
    chat.change({ turns: [{ id: 'u', role: 'user', text: chat.sent[0]!, steps: [] }], run: { ...running, step: 'Write DESIGN.md' } });
    await settle();
    expect(style.state().view?.tokens).toHaveLength(2);
    expect(await style.accept()).toBe(false);
    chat.change({ run: null });
    end(true);
    expect(await done).toBe(true);
    await settle();
    expect(style.state().running).toBe(false);
    expect(server.requests).toEqual([]);
    expect(server.accepted()).toBeNull();
  });

  it("a person's Accept sends the draft shown: one token, then the whole draft", async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    expect(await style.accept('font.body')).toBe(true);
    expect(server.requests[0]).toEqual({ base: 0, draft: designMd(), token: 'font.body' });
    expect(style.state().view?.accepted?.n).toBe(1);
    expect(style.state().view?.tokens.map((t) => t.state)).toEqual(['inferred', 'accepted']);
    expect(await style.accept()).toBe(true);
    expect(server.requests[1]).toEqual({ base: 1, draft: designMd(), token: null });
    expect(style.state().view?.tokens.map((t) => t.state)).toEqual(['accepted', 'accepted']);
  });

  it('says why an Accept was refused and reads the revision again', async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    await server.server.accept('p-1', { base: 0, draft: designMd([['color.primary', BLACK]]), token: null });
    expect(await style.accept()).toBe(false);
    expect(style.state().problem).toBe('the design system moved on');
    expect(style.state().view?.accepted?.n).toBe(1);
  });

  it('knows a style run joined after a reload, and that a design run is not one', async () => {
    const { style, chat } = styleWith();
    chat.change({ turns: [{ id: 'u', role: 'user', text: learnPrompt(['references/a.png']), steps: [] }], run: running });
    await style.load();
    expect(style.state().running).toBe(true);
    chat.change({ turns: [{ id: 'u2', role: 'user', text: 'Draw a screen', steps: [] }] });
    await settle();
    expect(style.state().running).toBe(false);
  });

  it('keeps what was read and says so when the draft cannot be read', async () => {
    const { style, engine } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    engine.engine.files = async () => {
      throw new Error('no answer');
    };
    await style.refresh();
    expect(style.state().readProblem).toBe('no answer');
    expect(style.state().draft?.text).toBe(designMd());
  });
});
