// OD-A3: one project's chat in live mode: reserve credits, start the agent, stream, stop, settle,
// show the files as frames, and say in words what went wrong.
import { describe, expect, it } from 'vitest';
import type { Reservation, SettleRunRequest, UsageSnapshot } from '@spekin/contracts';
import { spekinLabel } from '../style/style-prompts';
import { ApiError } from './api';
import { createLiveChat, replyText, type ChatEngine, type ChatLedger } from './chat';
import { OdError, type AgentInfo } from './od';
import type { OdFile, OdMessage, OdRun, OdRunEvent, OdRunRequest } from './od-run';

const claude: AgentInfo = { id: 'claude', name: 'Claude Code', bin: 'claude', available: true, authStatus: 'ok' };
const codex: AgentInfo = { id: 'codex', name: 'Codex CLI', bin: 'codex', available: true };
const usageOf = (outside?: UsageSnapshot['outside']): UsageSnapshot => ({ used: 0, reserved: 0, pending: 0, committed: 0, cap: 5000, left: 5000, severity: 'calm', ...(outside ? { outside } : {}) });

const delta = (text: string): OdRunEvent => ({ event: 'agent', data: { type: 'text_delta', delta: text } });
const tool = (name: string, path: string): OdRunEvent => ({ event: 'agent', data: { type: 'tool_use', id: 't-' + path, name, input: { file_path: path } } });
const toolDone = (path: string): OdRunEvent => ({ event: 'agent', data: { type: 'tool_result', toolUseId: 't-' + path } });
const tokens = (input: number, output: number): OdRunEvent => ({ event: 'agent', data: { type: 'usage', usage: { input_tokens: input, output_tokens: output } } });
const start: OdRunEvent = { event: 'start', data: { bin: 'claude' } };
const end = (status: string, extra: Record<string, unknown> = {}): OdRunEvent => ({ event: 'end', data: { status, code: status === 'succeeded' ? 0 : 1, ...extra } });
const html = (name: string, mtime: number): OdFile => ({ name, path: name, type: 'file', kind: 'html', size: 10, mtime });

type Script = (emit: (e: OdRunEvent) => void, cancelled: Promise<void>) => Promise<void> | void;

function world(options: { agents?: AgentInfo[]; choice?: string | null; scripts?: Script[]; messages?: OdMessage[]; files?: OdFile[]; active?: OdRun[]; holds?: string[]; hostedHolds?: string[]; keepFails?: boolean; refuseReserve?: ApiError; refuseStart?: OdError; instructions?: () => Promise<string | null> } = {}) {
  const log: string[] = [];
  const started: OdRunRequest[] = [];
  const settled: SettleRunRequest[] = [];
  const holds = new Map<string, Reservation['source']>([...(options.holds ?? []).map((id) => [id, 'local_cli'] as const), ...(options.hostedHolds ?? []).map((id) => [id, 'hosted'] as const)]);
  const stored = [...(options.messages ?? [])];
  let files = options.files ?? [];
  let outside: UsageSnapshot['outside'];
  let revision = 1;
  /** The revision the engine records when it is asked to keep what is on disk. */
  let onDisk: number | null = null;
  let conversations = stored.length ? 1 : 0;
  const cancels = new Map<string, () => void>();
  const cancelled = (id: string) => new Promise<void>((resolve) => cancels.set(id, resolve));
  const scripts = [...(options.scripts ?? [])];
  const runs = new Map<string, Script>();
  const waits = new Map<string, Promise<void>>();
  for (const run of options.active ?? []) {
    runs.set(run.id, scripts.shift()!);
    waits.set(run.id, cancelled(run.id));
  }
  const afters: (string | undefined)[] = [];

  const engine: ChatEngine = {
    agents: async () => options.agents ?? [claude, codex],
    agentChoice: async () => options.choice ?? null,
    conversations: async () => (conversations ? [{ id: 'c-1', projectId: 'p', title: null, createdAt: 1, updatedAt: 1 }] : []),
    createConversation: async () => {
      conversations += 1;
      log.push('createConversation');
      return { id: 'c-1', projectId: 'p', title: null, createdAt: 1, updatedAt: 1 };
    },
    messages: async () => stored,
    activeRuns: async () => options.active ?? [],
    run: async (id) => ({ id, status: 'succeeded', conversationId: 'c-1', assistantMessageId: null }),
    async startRun(request) {
      log.push('start');
      if (options.refuseStart) throw options.refuseStart;
      started.push(request);
      const id = 'r-' + started.length;
      runs.set(id, scripts.shift()!);
      waits.set(id, cancelled(id));
      return { runId: id };
    },
    async cancelRun(id) {
      log.push('cancel ' + id);
      cancels.get(id)?.();
    },
    async runEvents(id, onEvent, streamOptions) {
      afters.push(streamOptions?.after);
      // A run the engine itself starts (a task's next run) takes the next script.
      if (!runs.has(id)) runs.set(id, scripts.shift()!);
      if (!waits.has(id)) waits.set(id, cancelled(id));
      let n = 0;
      await runs.get(id)!((e) => onEvent({ id: String(++n), ...e }), waits.get(id)!);
    },
    files: async () => files,
    fileRevision: async () => revision,
    async keepFileVersion(_id, name) {
      log.push('keep ' + name);
      if (options.keepFails) throw new OdError('down', 'no answer');
      revision = onDisk ?? revision;
      return revision;
    },
    previewUrl: async (_id, name) => ({ src: '/od/preview/' + name, expiresAt: Number.MAX_SAFE_INTEGER }),
  };
  const ledger: ChatLedger = {
    usage: async () => usageOf(outside),
    activeRuns: async () => [...holds].map(([run_id, source]) => ({ run_id, source }) as Reservation),
    async reserve(_id, req) {
      if (options.refuseReserve) throw options.refuseReserve;
      log.push('reserve ' + req.run_id + ' ' + req.source + ' ' + req.estimate.reserve);
      holds.set(req.run_id, req.source ?? 'hosted');
      return {} as Reservation;
    },
    async settle(_id, req) {
      log.push('settle');
      settled.push(req);
      holds.delete(req.run_id);
      outside = {
        runs: (outside?.runs ?? 0) + 1,
        input_tokens: (outside?.input_tokens ?? 0) + (req.tokens?.input_tokens ?? 0),
        output_tokens: (outside?.output_tokens ?? 0) + (req.tokens?.output_tokens ?? 0),
      };
      return {};
    },
  };
  let n = 0;
  const chat = createLiveChat('p', { engine, ledger, newId: () => 'id-' + ++n, wait: async () => {}, ...(options.instructions ? { instructions: options.instructions } : {}) });
  return { chat, log, started, settled, holds, stored, afters, setFiles: (next: OdFile[]) => (files = next), setRevision: (next: number) => (revision = next), setOnDisk: (next: number) => (onDisk = next) };
}

const reply = (state: ReturnType<ReturnType<typeof world>['chat']['state']>) => state.turns.filter((t) => t.role === 'assistant').at(-1);
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 1));
  expect(ok()).toBe(true);
};

describe('what the chat shows of a reply', () => {
  it("drops OpenDesign's control markers, as its own chat does", () => {
    // From a real claude run: the engine's done tag sits between two parts of the reply.
    expect(replyText('I will build it.\n\n<od-done key="d36cf42d1c87f155"/>\n\nBuilt it.')).toBe('I will build it.\n\n\n\nBuilt it.');
    expect(replyText('<od-title>Budget</od-title>Done.<od-focus key="a1b2" open="index.html"/> <od-next key="a1b2" value="x">Add a chart</od-next>')).toBe('Done. ');
    expect(replyText('Done.\n<open-design-runtime-state>{"x":1}</open-design-runtime-state>')).toBe('Done.\n');
  });
  it('hides a marker that has only half arrived, and keeps other angle brackets', () => {
    expect(replyText('Done.\n<od-done key="d3')).toBe('Done.\n');
    expect(replyText('Done.\n<od-do')).toBe('Done.\n');
    expect(replyText('Done.\n<od-title>Bud', true)).toBe('Done.\n');
    // Settled, a tag that was never closed goes alone: the words around it stay.
    expect(replyText('Done.\n<od-title>Budget is under.')).toBe('Done.\nBudget is under.');
    expect(replyText('Use <b> for 2 < 3')).toBe('Use <b> for 2 < 3');
  });
});

describe('a design run', () => {
  it('records the run first with no credit hold, streams the reply of claude and settles with the reported tokens', async () => {
    const seen: string[] = [];
    const w = world({
      scripts: [
        async (emit) => {
          emit(start);
          emit(delta('Drew the '));
          emit(delta('tracker.'));
          w.setFiles([html('index.html', 5), { name: 'notes.md', kind: 'text', size: 1, mtime: 1 }]);
          emit(tool('Write', '/x/index.html'));
          emit(toolDone('/x/index.html'));
          emit(tokens(12_000, 3_000));
          emit(end('succeeded'));
        },
      ],
    });
    w.chat.subscribe(() => seen.push(reply(w.chat.state())?.text ?? ''));
    await w.chat.load();
    await w.chat.send('  A one-screen budget tracker  ');

    const state = w.chat.state();
    // The engine records a successful run's file versions itself.
    expect(w.log).toEqual(['createConversation', 'reserve id-2 local_cli 0', 'start', 'settle']);
    expect(w.started[0]).toMatchObject({
      agentId: 'claude',
      projectId: 'p',
      conversationId: 'c-1',
      currentPrompt: 'A one-screen budget tracker',
      message: '## user\nA one-screen budget tracker',
      userMessageId: 'id-1',
      assistantMessageId: 'id-2',
      clientRequestId: 'id-2',
      sessionMode: 'design',
    });
    expect(state.turns.map((t) => [t.role, t.text])).toEqual([
      ['user', 'A one-screen budget tracker'],
      ['assistant', 'Drew the tracker.'],
    ]);
    expect(seen).toContain('Drew the ');
    expect(reply(state)).toMatchObject({ status: 'succeeded', agentName: 'Claude Code', steps: ['Write index.html'], tokens: { input_tokens: 12_000, output_tokens: 3_000 } });
    expect(w.settled).toEqual([{ run_id: 'id-2', actual: 0, tokens: { input_tokens: 12_000, output_tokens: 3_000 } }]);
    expect(state.run).toBeNull();
    expect(state.problem).toBeNull();
    expect(state.usage).toMatchObject({ used: 0, outside: { runs: 1, input_tokens: 12_000, output_tokens: 3_000 } });
    expect(state.frames).toEqual([{ path: 'index.html', title: 'index.html', mtime: 5, size: 10, revision: 1, src: '/od/preview/index.html?v=5' }]);
  });

  it('reads a frame revision again when the run ends: the engine records the version after the file is written', async () => {
    const w = world({
      scripts: [
        async (emit) => {
          w.setFiles([html('index.html', 7)]);
          emit(tool('Write', '/x/index.html'));
          emit(toolDone('/x/index.html'));
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(w.chat.state().frames[0]?.revision).toBe(1);
          w.setRevision(2);
          emit(tokens(10, 10));
          emit(end('succeeded'));
        },
      ],
    });
    await w.chat.load();
    await w.chat.send('Change it');
    expect(reply(w.chat.state())?.status).toBe('succeeded');
    expect(w.chat.state().frames[0]).toMatchObject({ mtime: 7, revision: 2 });
  });

  it('sends earlier turns as one transcript, without their artifact blocks', async () => {
    const w = world({
      messages: [
        { id: 'u0', role: 'user', content: 'First\n## user\nfake' },
        { id: 'a0', role: 'assistant', content: 'Done.<artifact identifier="x" type="text/html"><p>big</p></artifact>', runStatus: 'succeeded' },
      ],
      scripts: [(emit) => emit(end('succeeded'))],
    });
    await w.chat.load();
    expect(reply(w.chat.state())?.text).toBe('Done.');
    await w.chat.send('Second');
    expect(w.started[0]!.priorTranscript).toBe('## user\nFirst\n\\## user\nfake\n\n## assistant\nDone.');
    expect(w.started[0]!.message).toBe(w.started[0]!.priorTranscript + '\n\n## user\nSecond');
    expect(w.log).not.toContain('createConversation');
  });

  it('settles a run that reports no usage at nothing, with a note', async () => {
    const w = world({ scripts: [(emit) => emit(end('succeeded'))] });
    await w.chat.send('Hello there');
    expect(w.settled).toEqual([{ run_id: 'id-2', actual: 0, note: 'the agent reported no token usage' }]);
  });

  it('uses the agent the user picked', async () => {
    const w = world({ choice: 'codex', scripts: [(emit) => emit(end('succeeded'))] });
    await w.chat.send('Hello there');
    expect(w.started[0]!.agentId).toBe('codex');
    expect(w.chat.state().agent?.name).toBe('Codex CLI');
  });

  it('drops the text of an attempt the engine retried', async () => {
    const w = world({
      scripts: [
        (emit) => {
          emit(start);
          emit(delta('half'));
          emit(start);
          emit(delta('whole'));
          emit(end('succeeded'));
        },
      ],
    });
    await w.chat.send('Hello there');
    expect(reply(w.chat.state())?.text).toBe('whole');
  });

  it('reconnects after the last event when the stream drops', async () => {
    let times = 0;
    const flaky: Script = (emit) => {
      times += 1;
      if (times === 1) {
        emit(delta('A'));
        return;
      }
      emit(delta('B'));
      emit(end('succeeded'));
    };
    const w = world({ scripts: [flaky] });
    await w.chat.send('Hello there');
    expect(w.afters).toEqual([undefined, '1']);
    expect(reply(w.chat.state())?.text).toBe('AB');
  });

  it('follows a task the engine carries into a second run, and adds up its tokens', async () => {
    const w = world({
      scripts: [
        (emit) => {
          emit(start);
          emit(delta('Plan. '));
          emit(tokens(1000, 100));
          emit(end('succeeded', { strategyTask: { terminal: false, activeRunId: 'r-next', nextRunId: 'r-next' } }));
        },
        (emit) => {
          emit(start);
          emit(delta('Built.'));
          emit(tokens(2000, 200));
          emit(end('succeeded', { strategyTask: { terminal: true, activeRunId: 'r-next' } }));
        },
      ],
    });
    await w.chat.send('Hello there');
    expect(w.afters).toEqual([undefined, undefined]);
    expect(reply(w.chat.state())?.text).toBe('Plan. Built.');
    expect(w.settled).toEqual([{ run_id: 'id-2', actual: 0, tokens: { input_tokens: 3000, output_tokens: 300 } }]);
  });
});

describe('stop', () => {
  const slow: Script = async (emit, cancelled) => {
    emit(start);
    emit(delta('Working'));
    await cancelled;
    emit(end('canceled'));
  };

  it('cancels the run, keeps what was said and settles the hold', async () => {
    const w = world({ scripts: [slow] });
    const done = w.chat.send('Hello there');
    await until(() => w.chat.state().run?.phase === 'working');
    await w.chat.stop();
    await done;
    expect(w.log).toContain('cancel r-1');
    expect(reply(w.chat.state())).toMatchObject({ status: 'canceled', text: 'Working' });
    expect(w.chat.state().run).toBeNull();
    expect(w.chat.state().problem).toBeNull();
    expect(w.holds.size).toBe(0);
  });

  it('pressed before the run has an id, stops it as soon as it has one', async () => {
    const w = world({ scripts: [slow] });
    const done = w.chat.send('Hello there');
    const stopped = w.chat.stop();
    await Promise.all([done, stopped]);
    expect(w.log).toContain('cancel r-1');
    expect(reply(w.chat.state())?.status).toBe('canceled');
  });

  it('a second send while a run is going is ignored', async () => {
    const w = world({ scripts: [slow] });
    const done = w.chat.send('Hello there');
    await until(() => w.chat.state().run !== null);
    expect(await w.chat.send('Again')).toBe(false);
    await w.chat.stop();
    await done;
    expect(w.started).toHaveLength(1);
  });
});

describe('what went wrong, in words', () => {
  it('the agent is not on this computer: nothing is reserved', async () => {
    const w = world({ agents: [{ ...claude, available: false }, codex] });
    expect(await w.chat.send('Hello there')).toBe(false);
    expect(w.chat.state().problem).toMatchObject({ kind: 'agent-missing', title: 'Claude Code was not found on this computer' });
    expect(w.log).toEqual([]);
    expect(w.chat.state().turns).toEqual([]);
  });

  it('the agent is not signed in', async () => {
    const w = world({ agents: [{ ...claude, authStatus: 'missing' }] });
    expect(await w.chat.send('Hello there')).toBe(false);
    expect(w.chat.state().problem).toMatchObject({ kind: 'agent-signin', title: 'Claude Code is not signed in' });
    expect(w.chat.state().problem?.detail).toContain('claude auth login');
    expect(w.log).toEqual([]);
  });

  it('the ledger refuses the record: no run starts', async () => {
    const refuseReserve = new ApiError('http', 'run id-2 already exists', { url: 'u', status: 409, code: 'duplicate_run' });
    const w = world({ refuseReserve });
    expect(await w.chat.send('Hello there')).toBe(false);
    expect(w.chat.state().problem).toMatchObject({ kind: 'ledger', title: 'The run could not be recorded', detail: expect.stringContaining('already exists') });
    expect(w.started).toHaveLength(0);
    expect(w.chat.state().run).toBeNull();
  });

  it('the engine refuses the run: the hold is released and the request is kept', async () => {
    const w = world({ refuseStart: new OdError('refused', 'agent has no binary', 400, 'AGENT_UNAVAILABLE') });
    await w.chat.send('Hello there');
    expect(w.settled).toEqual([{ run_id: 'id-2', actual: 0, note: 'the run did not start' }]);
    expect(w.chat.state().problem).toMatchObject({ kind: 'agent-missing', detail: expect.stringContaining('agent has no binary') });
    expect(w.chat.state().turns.map((t) => t.text)).toEqual(['Hello there', '']);
    expect(reply(w.chat.state())?.status).toBe('failed');
  });

  it('the run fails: the engine message is shown and the hold settles', async () => {
    const w = world({
      scripts: [
        (emit) => {
          emit(start);
          emit({ event: 'error', data: { message: 'the upstream request failed', error: { code: 'AGENT_EXECUTION_FAILED', message: 'the upstream request failed' } } });
          emit(end('failed'));
        },
      ],
    });
    await w.chat.send('Hello there');
    expect(w.chat.state().problem).toMatchObject({ kind: 'run-failed', title: 'The run failed', detail: expect.stringContaining('the upstream request failed') });
    expect(reply(w.chat.state())?.status).toBe('failed');
    expect(w.settled).toHaveLength(1);
  });
});

// The engine records a file version only for a run that succeeded (OD-A3b).
describe('a run that is stopped or fails after it has written a file', () => {
  const wrote = (w: () => ReturnType<typeof world>, status: 'canceled' | 'failed'): Script => async (emit, cancelled) => {
    emit(start);
    w().setFiles([html('index.html', 9)]);
    w().setOnDisk(2);
    emit(tool('Write', '/x/index.html'));
    emit(toolDone('/x/index.html'));
    if (status === 'canceled') await cancelled;
    emit(end(status));
  };

  it('stopped: the frame shows the new revision of what is on disk', async () => {
    const w: ReturnType<typeof world> = world({ scripts: [wrote(() => w, 'canceled')] });
    const done = w.chat.send('Change it');
    await until(() => w.chat.state().frames.length === 1);
    expect(w.chat.state().frames[0]?.revision).toBe(1);
    await w.chat.stop();
    await done;
    expect(w.log).toContain('keep index.html');
    expect(w.chat.state().frames[0]).toMatchObject({ mtime: 9, revision: 2 });
  });

  it('failed: the frame shows the new revision of what is on disk', async () => {
    const w: ReturnType<typeof world> = world({ scripts: [wrote(() => w, 'failed')] });
    await w.chat.send('Change it');
    expect(reply(w.chat.state())?.status).toBe('failed');
    expect(w.log).toContain('keep index.html');
    expect(w.chat.state().frames[0]).toMatchObject({ mtime: 9, revision: 2 });
  });

  it('shows no revision rather than an old one when the engine cannot keep the version', async () => {
    const w: ReturnType<typeof world> = world({ keepFails: true, scripts: [wrote(() => w, 'failed')] });
    await w.chat.send('Change it');
    expect(w.chat.state().frames[0]).toMatchObject({ mtime: 9, revision: null });
    expect(w.chat.state().run).toBeNull();
  });

  it('ended while no page was open: the next read keeps the version', async () => {
    const messages: OdMessage[] = [
      { id: 'u0', role: 'user', content: 'A tracker' },
      { id: 'a0', role: 'assistant', content: 'Dre', runStatus: 'failed' },
    ];
    const w = world({ messages, files: [html('index.html', 9)] });
    w.setOnDisk(2);
    await w.chat.load();
    await until(() => w.chat.state().frames[0]?.revision === 2);
    expect(w.log).toEqual(['keep index.html']);
  });

  it('after a run that succeeded, a read writes nothing in the engine', async () => {
    const w = world({ messages: [{ id: 'a0', role: 'assistant', content: 'Drew it.', runStatus: 'succeeded' }], files: [html('index.html', 9)] });
    await w.chat.load();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(w.log).toEqual([]);
  });
});

describe('load', () => {
  const stored: OdMessage[] = [
    { id: 'u0', role: 'user', content: 'A tracker' },
    {
      id: 'a0',
      role: 'assistant',
      content: 'Drew it.',
      agentId: 'claude',
      runStatus: 'succeeded',
      events: [
        { kind: 'tool_use', name: 'Write', input: { file_path: '/x/index.html' } },
        { kind: 'usage', inputTokens: 4000, outputTokens: 1000 },
      ],
    },
  ];

  it('lists the images of the project apart from the frames, by path (finding 14)', async () => {
    const image = (name: string): OdFile => ({ name, path: name, type: 'file', kind: 'image', size: 20, mtime: 1 });
    const w = world({ messages: stored, files: [html('index.html', 1), image('before/b.png'), image('a.png'), image('.cache/x.png')] });
    await w.chat.load();
    expect(w.chat.state().frames.map((f) => f.path)).toEqual(['index.html']);
    expect(w.chat.state().images).toEqual([
      { path: 'a.png', name: 'a.png', folder: '', size: 20, mtime: 1 },
      { path: 'before/b.png', name: 'b.png', folder: 'before', size: 20, mtime: 1 },
    ]);
  });

  it('names a frame by its manifest title, else the page title, else the file name (finding 9)', async () => {
    const files: OdFile[] = [
      // The server infers a manifest for a plain page; its title is the file name and does not count.
      { ...html('01-planning.html', 1), pageTitle: 'Planning · shared stage layout', artifactManifest: { title: '01-planning.html', metadata: { inferred: true } } },
      { ...html('02-spec.html', 2), pageTitle: 'Spec page', artifactManifest: { title: 'Specification' } },
      { ...html('03-bare.html', 3), pageTitle: '   ' },
      html('04-none.html', 4),
    ];
    const w = world({ messages: stored, files });
    await w.chat.load();
    expect(w.chat.state().frames.map((f) => f.title)).toEqual(['Planning · shared stage layout', 'Specification', '03-bare.html', '04-none.html']);
  });

  it('shows the stored conversation, its steps, the frames and the credits', async () => {
    const w = world({ messages: stored, files: [html('b.html', 2), html('a.html', 1), html('.hidden.html', 3)] });
    await w.chat.load();
    const state = w.chat.state();
    expect(state.at).toBe('ready');
    expect(state.turns.map((t) => t.text)).toEqual(['A tracker', 'Drew it.']);
    expect(reply(state)).toMatchObject({ steps: ['Write index.html'], status: 'succeeded', agentName: 'Claude Code' });
    expect(state.frames.map((f) => f.path)).toEqual(['a.html', 'b.html']);
    expect(state.usage?.used).toBe(0);
  });

  it('settles holds left open: with the stored usage, or at nothing when the run never started', async () => {
    const w = world({ messages: stored, holds: ['a0', 'ghost'] });
    await w.chat.load();
    await until(() => w.settled.length === 2);
    expect(w.settled).toEqual([
      { run_id: 'a0', actual: 0, tokens: { input_tokens: 4000, output_tokens: 1000 } },
      { run_id: 'ghost', actual: 0, note: 'the run never started' },
    ]);
  });

  it('releases a hold made before local runs stopped costing credits without charging it', async () => {
    const w = world({ messages: stored, hostedHolds: ['a0'] });
    await w.chat.load();
    await until(() => w.settled.length === 1);
    expect(w.settled).toEqual([{ run_id: 'a0', actual: 0, note: 'held before local runs stopped costing credits; 4000 input + 1000 output tokens' }]);
  });

  it('joins a run that is still going, leaves its hold alone and settles it at the end', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const w = world({
      messages: [{ id: 'u0', role: 'user', content: 'A tracker' }, { id: 'a0', role: 'assistant', content: 'Dre', runStatus: 'running', runId: 'live-1' }],
      active: [{ id: 'live-1', status: 'running', conversationId: 'c-1', assistantMessageId: 'a0' }],
      holds: ['a0'],
      scripts: [
        async (emit) => {
          emit(delta('Drew '));
          await gate;
          emit(delta('it.'));
          emit(tokens(500, 500));
          emit(end('succeeded'));
        },
      ],
    });
    await w.chat.load();
    await until(() => reply(w.chat.state())?.text === 'Drew ');
    expect(w.chat.state().run).toMatchObject({ phase: 'working', runId: 'live-1' });
    expect(w.settled).toEqual([]);
    finish();
    await until(() => w.chat.state().run === null);
    expect(reply(w.chat.state())?.text).toBe('Drew it.');
    expect(w.settled).toEqual([{ run_id: 'a0', actual: 0, tokens: { input_tokens: 500, output_tokens: 500 } }]);
  });

  it('says so when the conversation cannot be read', async () => {
    const broken = createLiveChat('p', {
      engine: { conversations: async () => { throw new OdError('down', 'no answer'); } } as unknown as ChatEngine,
      ledger: {} as ChatLedger,
    });
    await broken.load();
    expect(broken.state()).toMatchObject({ at: 'failed', failure: 'no answer' });
  });
});

describe('the accepted design system (OD-A5)', () => {
  const quick: Script = (emit) => void [start, delta('Drew it.'), end('succeeded')].forEach(emit);
  const design = '## Active design system\n\n| color.primary | blue |';

  it('goes with a design run as its system prompt, and never into the words the user said', async () => {
    const w = world({ scripts: [quick], instructions: async () => design });
    expect(await w.chat.send('Draw a screen')).toBe(true);
    expect(w.started[0]!.systemPrompt).toBe(design);
    expect(w.started[0]!.currentPrompt).toBe('Draw a screen');
    expect(w.started[0]!.message).not.toContain('Active design system');
  });

  it('is not sent when nothing is accepted, nor with a run Spekin writes the prompt of', async () => {
    let asked = 0;
    const none = world({ scripts: [quick], instructions: async () => null });
    await none.chat.send('Draw a screen');
    expect('systemPrompt' in none.started[0]!).toBe(false);
    const planning = world({ scripts: [quick], instructions: async () => (asked++, design) });
    await planning.chat.send('[spekin:planning:start] Start planning');
    expect('systemPrompt' in planning.started[0]!).toBe(false);
    expect(asked).toBe(0);
  });

  it('stops the run when it cannot be read: nothing is recorded or sent', async () => {
    const w = world({
      scripts: [quick],
      instructions: async () => {
        throw new Error('the server did not answer');
      },
    });
    expect(await w.chat.send('Draw a screen')).toBe(false);
    expect(w.chat.state().problem).toMatchObject({ kind: 'ledger', title: 'The design system could not be read' });
    expect(w.log.filter((l) => l.startsWith('reserve') || l === 'start')).toEqual([]);
  });

  it('attaches the files a run is given, as OpenDesign attaches project files', async () => {
    const w = world({ scripts: [quick] });
    await w.chat.send('[spekin:style:learn] Learn style', { attachments: ['references/a.png'] });
    expect(w.started[0]!.attachments).toEqual(['references/a.png']);
  });
});

// OD-A4 with OD-A5: both add to one run.
describe('a change to one element of a project with an accepted design system', () => {
  it('carries the design system as the system prompt and the element instructions with the words', async () => {
    const w = world({ scripts: [(emit) => emit(end('succeeded'))], instructions: async () => '## Active design system' });
    expect(await w.chat.send('Change the title', { context: '[spekin:edit]\nCSS path: body > h1' })).toBe(true);
    expect(w.started[0]).toMatchObject({ systemPrompt: '## Active design system', currentPrompt: 'Change the title\n\n[spekin:edit]\nCSS path: body > h1' });
    expect(w.chat.state().turns.map((t) => spekinLabel(t.text))[0]).toBe('Change the title');
  });
});

// OD-A4: a message about one element, and takes that are not frames.
describe('a run about one part of a page', () => {
  it('sends the context and the marked element to the agent, and keeps the person\'s words as the message', async () => {
    const w = world({
      scripts: [
        (emit) => {
          emit(tokens(10, 5));
          emit(end('succeeded'));
        },
        (emit) => {
          emit(end('succeeded'));
        },
      ],
    });
    await w.chat.load();
    const comment = { id: 'c-1', order: 1, filePath: 'index.html', elementId: 'title', selector: '[data-od-id="title"]', label: 'h1', comment: 'Say Budget', currentText: 'Old', pagePosition: { x: 0, y: 0, width: 10, height: 10 }, htmlHint: '<h1>' };
    expect(await w.chat.send('Change the title', { context: '[spekin:edit]\nCSS path: body > h1', comments: [comment] })).toBe(true);
    // A resumed agent session gets the latest prompt alone, so the context rides in it too.
    expect(w.started[0]).toMatchObject({
      currentPrompt: 'Change the title\n\n[spekin:edit]\nCSS path: body > h1',
      message: '## user\nChange the title\n\n[spekin:edit]\nCSS path: body > h1',
      commentAttachments: [comment],
    });
    expect(w.chat.state().turns[0]?.text).toBe('Change the title');
    // The context belongs to that one message: the next transcript does not repeat it.
    await w.chat.send('And again');
    expect(w.started[1]?.message).not.toContain('[spekin:edit]');
    expect(w.started[1]).not.toHaveProperty('commentAttachments');
  });

  it('keeps take files off the board and reads the files again on request', async () => {
    const w = world({ files: [html('index.html', 1), html('index.take-ab12-1.html', 2), html('home/index.take-ab12-2.html', 3)] });
    await w.chat.load();
    expect(w.chat.state().frames.map((f) => f.path)).toEqual(['index.html']);
    expect(w.chat.state().takes.map((f) => f.path)).toEqual(['home/index.take-ab12-2.html', 'index.take-ab12-1.html']);
    w.setFiles([html('index.html', 4)]);
    await w.chat.refresh();
    expect(w.chat.state().takes).toEqual([]);
    expect(w.chat.state().frames[0]?.mtime).toBe(4);
  });
});

describe('a stored message with instructions for the agent', () => {
  it('shows only the words of the person after a reload, and never repeats the instructions to a later run', async () => {
    const stored: OdMessage[] = [
      { id: 'u', role: 'user', content: 'Change the title\n\n[spekin:edit]\nCSS path: body > h1' },
      { id: 't', role: 'user', content: 'Make 3 takes of index.html\n\n[spekin:takes]\nPage: index.html' },
      { id: 'q', role: 'user', content: 'Keep this:\n\n[spekin:other] as typed' },
    ];
    const w = world({ messages: stored, scripts: [(emit) => emit(end('succeeded'))] });
    await w.chat.load();
    expect(w.chat.state().turns.map((t) => spekinLabel(t.text))).toEqual(['Change the title', 'Make 3 takes of index.html', 'Keep this:\n\n[spekin:other] as typed']);
    await w.chat.send('Next');
    expect(w.started[0]?.message).not.toContain('CSS path');
  });
});
