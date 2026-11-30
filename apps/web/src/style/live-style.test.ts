// OD-A5, S30 and S14: the DESIGN.md draft in the engine, its token states from the server, and a
// person's Accept. A run accepts nothing.
import { describe, expect, it } from 'vitest';
import { BLACK, designMd, styleWith, TOKENS } from '../intake/fakes.testutil';
import { settle } from '../planning/fakes.testutil';
import { hasChanges, isDraftAccepted } from './live-style';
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

  it("a person's choice about one token stays in the draft: nothing is accepted", async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    expect(await style.choose('font.body', 'accept')).toBe(true);
    expect(server.choices).toEqual([{ draft: designMd(), token: 'font.body', choice: 'accept' }]);
    expect(style.state().view?.tokens.map((t) => [t.token.name, t.state, t.choice])).toEqual([
      ['color.primary', 'inferred', null],
      ['font.body', 'accepted', 'accept'],
    ]);
    expect(await style.choose('color.primary', 'dismiss')).toBe(true);
    expect(style.state().view?.tokens.map((t) => t.token.name)).toEqual(['font.body']);
    expect(server.requests).toEqual([]);
    expect(server.accepted()).toBeNull();
    expect(style.state().view?.accepted).toBeNull();
    expect(isDraftAccepted(style.state())).toBe(false);
  });

  it('only accepting the whole draft records a revision, with the choices made in it', async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    await style.choose('color.primary', 'dismiss');
    expect(await style.accept()).toBe(true);
    expect(server.requests).toEqual([{ base: 0, draft: designMd() }]);
    expect(style.state().view?.accepted?.n).toBe(1);
    expect(style.state().view?.accepted?.tokens.map((t) => t.name)).toEqual(['font.body']);
    // The dismissed row is still in the file, and the draft still reads as accepted.
    expect(isDraftAccepted(style.state())).toBe(true);
    expect(hasChanges(style.state())).toBe(false);
  });

  it('an open conflict keeps the confirmed value, so nothing new is left to accept', async () => {
    const { style, engine } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    await style.accept();
    engine.put('DESIGN.md', designMd([['color.primary', BLACK], TOKENS[1]!]));
    await style.refresh();
    expect(style.state().view?.tokens[0]?.state).toBe('conflict');
    expect(hasChanges(style.state())).toBe(false);
    expect(isDraftAccepted(style.state())).toBe(false);
    await style.choose('color.primary', 'accept');
    expect(hasChanges(style.state())).toBe(true);
    expect(isDraftAccepted(style.state())).toBe(false);
  });

  it('says why an Accept was refused and reads the revision again', async () => {
    const { style, server } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    await server.server.accept('p-1', { base: 0, draft: designMd([['color.primary', BLACK]]) });
    expect(await style.accept()).toBe(false);
    expect(style.state().problem).toBe('the design system moved on');
    expect(style.state().view?.accepted?.n).toBe(1);
  });

  it('says why a choice was refused, and decides nothing while a run is going', async () => {
    const { style, server, chat } = styleWith({ 'DESIGN.md': designMd() });
    await style.load();
    expect(await style.choose('color.none', 'accept')).toBe(false);
    expect(style.state().problem).toBe('the draft has no token color.none');
    chat.change({ run: running });
    await settle();
    expect(await style.choose('font.body', 'accept')).toBe(false);
    expect(server.choices).toHaveLength(1);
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
