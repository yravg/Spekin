// One project's chat in live mode (card OD-A3, ADR 0009). A message is one design run of a local
// agent in OpenDesign's daemon: the run is opened in the Rust ledger first, the reply streams in,
// Stop cancels it, and it is settled with the tokens the run reports. The agent's own plan bills
// it, so no Spekin credits are held or charged (card OD-A3b, ADR 0005). The daemon keeps the
// conversation and the files; this object only reads them back, so a reload shows the same chat.
// Framework-free: the screens subscribe to it, and a run goes on while the user is elsewhere.
import type { ModelSourceKind, Reservation, ReserveRunRequest, RunTokens, SettleRunRequest, UsageSnapshot } from '@spekin/contracts';
import { designInstructions, withoutInstructions } from '../style/style-prompts';
import { ApiError, fetchActiveRuns, fetchDesignSystem, fetchUsage, reserveRun, settleRun } from './api';
import { odClient, OdError, type AgentInfo, type OdClient } from './od';
import { odRunClient, type OdCommentAttachment, type OdFile, type OdMessage, type OdRun, type OdRunClient, type OdRunEvent, type OdRunStatus, type OdStoredEvent } from './od-run';
import { isTakePath } from './takes';

/** Who bills a design run in live mode: the command-line agent on this computer. */
const SOURCE: ModelSourceKind = 'local_cli';
/** Nothing is held for such a run (the ledger would ignore a hold anyway). */
const NO_HOLD = { min: 0, max: 0, reserve: 0 };
/** Live mode has one person until sign-in exists. */
const PERSON = 'local';
/** The agent used when the user has not picked one. */
const DEFAULT_AGENT = 'claude';
/** Entries of the engine's agent list that are not a command-line agent on this computer. */
export const NOT_LOCAL_AGENTS = new Set(['amr', 'byok-opencode']);
/** Connections tried in a row without a single event before asking the engine how the run stands. */
const RECONNECTS = 5;
/** OpenDesign's limit for one earlier message inside the transcript. */
const TRANSCRIPT_MESSAGE_CHARS = 12_000;

export type ChatEngine = Pick<OdClient, 'agents'> &
  Pick<OdRunClient, 'agentChoice' | 'conversations' | 'createConversation' | 'messages' | 'activeRuns' | 'run' | 'startRun' | 'cancelRun' | 'runEvents' | 'files' | 'fileRevision' | 'keepFileVersion' | 'previewUrl'>;

export interface ChatLedger {
  usage(projectId: string): Promise<UsageSnapshot | null>;
  /** Runs not settled yet. */
  activeRuns(projectId: string): Promise<Reservation[]>;
  reserve(projectId: string, request: ReserveRunRequest): Promise<Reservation>;
  settle(projectId: string, request: SettleRunRequest): Promise<unknown>;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** The tools the agent used, in order, as "Write index.html". */
  steps: string[];
  status?: OdRunStatus;
  agentName?: string;
  tokens?: RunTokens;
}

/** One HTML file of the project, as a frame on the canvas. Always a draft: only a person accepts. */
export interface ChatFrame {
  path: string;
  title: string;
  mtime: number;
  size: number;
  revision: number | null;
  /** A sandboxed preview address; it changes when the file does. */
  src: string;
}

/** One image file of the project, listed under the board (finding 14). */
export interface ChatImage {
  path: string;
  /** The file name alone. */
  name: string;
  /** Its folder, "" at the top of the project. */
  folder: string;
  size: number;
  mtime: number;
}

export type ProblemKind = 'agent-missing' | 'agent-signin' | 'engine' | 'ledger' | 'start-failed' | 'run-failed' | 'settle-failed';
export interface ChatProblem {
  kind: ProblemKind;
  title: string;
  /** What happened and the next action. */
  detail: string;
}

export interface ChatRunState {
  phase: 'reserving' | 'starting' | 'working' | 'stopping';
  runId: string | null;
  startedAt: number;
  /** The latest tool the agent used. */
  step: string;
  agentName: string;
  /** Tokens reported so far. */
  tokens: number;
}

export interface ChatState {
  at: 'loading' | 'ready' | 'failed';
  failure: string | null;
  turns: ChatTurn[];
  run: ChatRunState | null;
  problem: ChatProblem | null;
  frames: ChatFrame[];
  /** Take files of frames (S31): shown beside their frame, never a frame themselves. */
  takes: ChatFrame[];
  framesProblem: string | null;
  /** Images uploaded to the project (finding 14): files, not frames; shown under the board to see and pick. */
  images?: ChatImage[];
  /** The agent the next message goes to; null until the engine has looked for it. */
  agent: AgentInfo | null;
  usage: UsageSnapshot | null;
}

/** What goes with one message and is not shown as the person's words. */
export interface SendOptions {
  /** Files of the project the run is given, as OpenDesign attaches them. */
  attachments?: string[];
  /** Instructions for the agent about this message, after the person's words; begins with `[spekin:`. */
  context?: string;
  /** Elements the person marked in a preview. */
  comments?: OdCommentAttachment[];
}

export interface LiveChat {
  state(): ChatState;
  subscribe(listener: () => void): () => void;
  /** Reads the conversation, files and credits once, and joins a run that is still going. */
  load(): Promise<void>;
  /** Looks for the agent again, after the user changed it or signed in. */
  checkAgent(): Promise<void>;
  /** Runs one message. Resolves when the run has ended and settled; false when nothing was sent. */
  send(text: string, options?: SendOptions): Promise<boolean>;
  /** Reads the project's files again, after something other than a run changed them. */
  refresh(): Promise<void>;
  stop(): Promise<void>;
}

export interface LiveChatOptions {
  engine: ChatEngine;
  ledger: ChatLedger;
  newId?: () => string;
  now?: () => number;
  /** The pause before another connection to a run's stream. */
  wait?: (ms: number) => Promise<void>;
  /**
   * What every design run is told besides the person's words: the project's accepted design system
   * (card OD-A5), as the run's system prompt. Null when there is none. Prompts Spekin writes
   * itself (planning, style) start with `[spekin:` and do not get it.
   */
  instructions?: () => Promise<string | null>;
  /** Last detected agent from this session, so switching projects never flashes "Looking for an agent…". */
  initialAgent?: AgentInfo | null;
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : text.trim() + '.');
const baseName = (path: string) => path.split('/').filter(Boolean).pop() ?? path;
const terminal = (status: OdRunStatus | undefined) => status === 'succeeded' || status === 'failed' || status === 'canceled';

/** A form the agent asked with (`<question-form>`), as plain lines: Spekin draws no form for it. */
function questions(block: string): string {
  const body = block.replace(/^<question-form\b[^>]*>/, '').replace(/<\/question-form>$/, '');
  try {
    const form = JSON.parse(body) as { questions?: { label?: unknown }[] };
    const labels = (form.questions ?? []).flatMap((q) => (typeof q.label === 'string' ? ['• ' + q.label] : []));
    return labels.length ? 'The agent asked, answer in your next message:\n' + labels.join('\n') : '';
  } catch {
    return '';
  }
}

// OpenDesign's control markers, meant for the engine and not the reader (its chat strips them again,
// apps/web/src/artifacts/internal-markers.ts): a real run left a done tag in the reply.
const MARKER_BLOCK_RE = /<(od-title|od-next|open-design-plan-contract|open-design-runtime-state)\b[^>]*(?<!\/)>[\s\S]*?<\/\1\s*>/gi;
const MARKER_TAG_RE = /<\/?(?:od-title|od-next|od-done|od-focus|open-design-plan-contract|open-design-runtime-state)\b[^>]*>/gi;
const OPEN_BLOCK_RE = /<(?:od-title|od-next|open-design-plan-contract|open-design-runtime-state)\b[^>]*(?<!\/)>[\s\S]*$/i;

function stripControlMarkers(text: string, streaming: boolean): string {
  let out = text.replace(MARKER_BLOCK_RE, '');
  // A block still arriving is hidden to the end; settled, its stray tag goes alone.
  if (streaming) out = out.replace(OPEN_BLOCK_RE, '');
  out = out.replace(MARKER_TAG_RE, '');
  // A tag cut off mid-way at the end of the text.
  const tail = /<\/?(o[a-z-]*)(?:\s[^<>]*)?$/i.exec(out);
  const name = tail?.[1]?.toLowerCase() ?? '';
  if (tail && ['od-', 'open-design-'].some((start) => start.startsWith(name) || name.startsWith(start))) out = out.slice(0, tail.index);
  return out;
}

/** The reply as the chat shows it: file blocks, cards and control markers stay out of the text. */
export function replyText(raw: string, streaming = false): string {
  return stripControlMarkers(raw, streaming)
    .replace(/<artifact\b[\s\S]*?(<\/artifact>|$)/g, '')
    .replace(/<od-card\b[\s\S]*?(<\/od-card>|$)/g, '')
    .replace(/<question-form\b[\s\S]*?<\/question-form>/g, questions)
    .trimStart();
}

/** OpenDesign's transcript: command-line agents take one prompt, so the turns become one text. */
export function transcript(turns: Pick<ChatTurn, 'role' | 'text'>[]): string {
  return turns
    .filter((t) => t.text.trim())
    .map((t) => {
      const text = t.text.trim();
      const cut =
        text.length <= TRANSCRIPT_MESSAGE_CHARS ? text : text.slice(0, TRANSCRIPT_MESSAGE_CHARS) + '\n\n[truncated; the full text is in the saved conversation]';
      return '## ' + t.role + '\n' + cut.replace(/^(## (?:user|assistant)[ \t]*)(\r?)$/gm, '\\$1$2');
    })
    .join('\n\n');
}

function stepOf(name: string, input: unknown): string {
  const record = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const path = [record.file_path, record.path].find((v): v is string => typeof v === 'string');
  return path ? name + ' ' + baseName(path) : name;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

function storedTokens(events: OdStoredEvent[] | undefined): RunTokens | undefined {
  const usage = events?.filter((e) => e.kind === 'usage').at(-1);
  const tokens = { input_tokens: count(usage?.inputTokens), output_tokens: count(usage?.outputTokens) };
  return tokens.input_tokens || tokens.output_tokens ? tokens : undefined;
}

const settlement = (runId: string, tokens: RunTokens | undefined, note = 'the agent reported no token usage'): SettleRunRequest =>
  tokens ? { run_id: runId, actual: 0, tokens } : { run_id: runId, actual: 0, note };

/** The agent a message goes to, or why none can take it. */
export function pickAgent(agents: AgentInfo[], choice: string | null): { agent: AgentInfo; problem: null } | { agent: AgentInfo | null; problem: ChatProblem } {
  const wanted = choice && !NOT_LOCAL_AGENTS.has(choice) ? choice : DEFAULT_AGENT;
  const agent = agents.find((a) => a.id === wanted) ?? null;
  const name = agent?.name ?? (wanted === DEFAULT_AGENT ? 'Claude Code' : wanted);
  if (!agent?.available) {
    return {
      agent,
      problem: { kind: 'agent-missing', title: name + ' was not found on this computer', detail: 'Install it, or choose another agent on Models and usage, then send again.' },
    };
  }
  if (agent.authStatus === 'missing') {
    const how = agent.id === 'claude' ? 'Run `claude auth login` in a terminal' : 'Sign in to it in a terminal';
    return { agent, problem: { kind: 'agent-signin', title: name + ' is not signed in', detail: how + ', then send again.' } };
  }
  return { agent, problem: null };
}

/** A run that did not start or did not finish, in words and with the next action. */
function failure(kind: 'start-failed' | 'run-failed', error: { message: string; code?: string | undefined } | null, agentName: string): ChatProblem {
  const message = sentence(error?.message || 'The agent gave no reason');
  if (error?.code === 'AGENT_UNAVAILABLE') {
    return { kind: 'agent-missing', title: agentName + ' could not be started', detail: message + ' Check it on Models and usage, then send again.' };
  }
  if (error?.code === 'AGENT_AUTH_REQUIRED') {
    return { kind: 'agent-signin', title: agentName + ' is not signed in', detail: message + ' Sign in to it in a terminal, then send again.' };
  }
  return { kind, title: kind === 'start-failed' ? 'The run did not start' : 'The run failed', detail: message + ' Send the message again, or choose another agent on Models and usage.' };
}

interface Ended {
  status: OdRunStatus;
  next: string | null;
}

export function createLiveChat(projectId: string, options: LiveChatOptions): LiveChat {
  const { engine, ledger, newId = () => crypto.randomUUID(), now = () => Date.now(), wait = (ms) => new Promise<void>((r) => setTimeout(r, ms)) } = options;
  let state: ChatState = {
    at: 'loading',
    failure: null,
    turns: [],
    run: null,
    problem: null,
    frames: [],
    takes: [],
    framesProblem: null,
    agent: options.initialAgent ?? null,
    usage: null,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<ChatState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const setRun = (patch: Partial<ChatRunState>) => {
    if (state.run) set({ run: { ...state.run, ...patch } });
  };
  const setTurn = (id: string, patch: Partial<ChatTurn>) => set({ turns: state.turns.map((t) => (t.id === id ? { ...t, ...patch } : t)) });

  let conversationId: string | null = null;
  let loading: Promise<void> | null = null;
  /** True from the moment a message is accepted until its run has settled. */
  let busy = false;
  let stopWanted = false;
  let agents: Promise<[AgentInfo[], string | null]> | null = null;

  // ── The agent ──
  async function agentFor(fresh: boolean) {
    if (fresh || !agents) agents = Promise.all([engine.agents(fresh ? { fresh: true } : undefined), engine.agentChoice().catch(() => null)]);
    try {
      const picked = pickAgent(...(await agents));
      if (picked.agent) lastKnownAgent = picked.agent;
      set({
        agent: picked.agent,
        // Surface agent detection problems immediately, or clear stale ones when an agent is ready.
        ...(picked.problem
          ? !state.problem || state.problem.kind.startsWith('agent-')
            ? { problem: picked.problem }
            : {}
          : state.problem?.kind.startsWith('agent-')
            ? { problem: null }
            : {}),
      });
      return picked;
    } catch (error) {
      agents = null;
      throw error;
    }
  }

  // ── Frames and credits ──
  const drawn = new Map<string, { frame: ChatFrame; expiresAt: number }>();
  let reading = 0;
  /** Files whose version could not be kept, by the change it was for: their frame shows no number. */
  const unversioned = new Map<string, number>();
  /** The HTML files that are frames on the canvas. */
  const visible = (f: OdFile) => f.type !== 'dir' && !f.name.split('/').some((part) => part.startsWith('.'));
  /** The project's images, by path (finding 14). */
  const imagesOf = (files: OdFile[]): ChatImage[] =>
    files
      .filter((f) => f.kind === 'image' && visible(f))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => {
        const cut = f.name.lastIndexOf('/');
        return { path: f.name, name: f.name.slice(cut + 1), folder: cut < 0 ? '' : f.name.slice(0, cut), size: f.size, mtime: f.mtime };
      });
  const pagesOf = (files: OdFile[]) => files.filter((f) => f.kind === 'html' && f.type !== 'dir' && !f.name.split('/').some((part) => part.startsWith('.')));
  /**
   * A frame's name (finding 9): a manifest title someone wrote, then the page's own <title>, then
   * the file name. An inferred manifest's title is only the file name, so it does not count.
   */
  const frameTitle = (file: OdFile) => {
    const manifest = file.artifactManifest;
    const written = manifest?.metadata?.inferred ? '' : manifest?.title?.trim();
    return written || file.pageTitle?.trim() || baseName(file.name);
  };
  async function frameOf(file: OdFile, fresh: boolean): Promise<ChatFrame> {
    const had = drawn.get(file.name);
    if (!fresh && had && had.frame.mtime === file.mtime && had.expiresAt > now() + 60_000) return had.frame;
    const [preview, revision] = await Promise.all([engine.previewUrl(projectId, file.name), engine.fileRevision(projectId, file.name).catch(() => null)]);
    const frame: ChatFrame = {
      path: file.name,
      title: frameTitle(file),
      mtime: file.mtime,
      size: file.size,
      revision: unversioned.get(file.name) === file.mtime ? null : revision,
      src: preview.src + '?v=' + Math.round(file.mtime),
    };
    drawn.set(file.name, { frame, expiresAt: preview.expiresAt || now() + 45 * 60_000 });
    return frame;
  }
  /** `fresh` reads every revision again: the engine records a run's versions after the files are written. */
  async function readFrames(fresh = false) {
    const mine = ++reading;
    try {
      const files = await engine.files(projectId);
      const pages = pagesOf(files);
      const frames = await Promise.all(pages.sort((a, b) => a.name.localeCompare(b.name)).map((file) => frameOf(file, fresh)));
      // Only the newest read may draw.
      if (mine === reading) set({ frames: frames.filter((f) => !isTakePath(f.path)), takes: frames.filter((f) => isTakePath(f.path)), images: imagesOf(files), framesProblem: null });
    } catch (error) {
      if (mine === reading) set({ framesProblem: said(error) });
    }
  }
  /**
   * The engine records a file version only for a run that succeeded. After a stopped or failed run
   * it is asked to keep what is on disk, so a frame's number is that of the page it shows.
   */
  async function keepVersions() {
    // When the files cannot be listed, reading the frames says so.
    const pages = pagesOf(await engine.files(projectId).catch(() => []));
    await Promise.all(
      pages.map((file) =>
        engine.keepFileVersion(projectId, file.name).then(
          () => void unversioned.delete(file.name),
          () => void unversioned.set(file.name, file.mtime),
        ),
      ),
    );
  }
  async function readUsage() {
    try {
      set({ usage: await ledger.usage(projectId) });
    } catch {
      // The meter keeps its last numbers.
    }
  }
  async function settle(request: SettleRunRequest) {
    try {
      await ledger.settle(projectId, request);
    } catch (error) {
      // Another window settled it, or the run was started without a hold.
      if (error instanceof ApiError && (error.code === 'already_settled' || error.code === 'no_reservation')) return;
      if (!state.problem) {
        set({
          problem: { kind: 'settle-failed', title: 'The usage of this run was not recorded', detail: sentence(said(error)) + ' Reload the page to record it.' },
        });
      }
    }
  }

  // ── One run ──
  /** Reads a run's events to its end, adding to the reply `before` already holds. */
  async function consume(runId: string, messageId: string, before: { text: string; steps: string[] }, totals: RunTokens, report: { error: { message: string; code?: string | undefined } | null }): Promise<Ended> {
    let text = '';
    let steps: string[] = [];
    let used: RunTokens | null = null;
    let started = false;
    let ended: Ended | null = null;
    let lastId: string | undefined;
    const writing = new Set<string>();
    const show = () => setTurn(messageId, { text: replyText(before.text + text, true), steps: [...before.steps, ...steps], status: 'running' });
    const onEvent = (e: OdRunEvent) => {
      if (e.id) lastId = e.id;
      if (state.run?.phase === 'starting') setRun({ phase: 'working' });
      const data = e.data;
      if (e.event === 'start') {
        // A second start is the engine trying the same run again: the first attempt's words go.
        if (started) {
          text = '';
          steps = [];
          show();
        }
        started = true;
      } else if (e.event === 'stdout') {
        text += String(data.chunk ?? '');
        show();
      } else if (e.event === 'agent') {
        if (data.type === 'text_delta') {
          text += String(data.delta ?? '');
          show();
        } else if (data.type === 'tool_use') {
          const step = stepOf(String(data.name ?? 'Tool'), data.input);
          steps = [...steps, step];
          if (/write|edit|patch/i.test(String(data.name))) writing.add(String(data.id));
          setRun({ step });
          show();
        } else if (data.type === 'tool_result') {
          // A file the agent just wrote shows on the canvas while the run goes on.
          if (writing.delete(String(data.toolUseId))) void readFrames();
        } else if (data.type === 'usage' || data.type === 'request_usage') {
          const usage = (data.usage ?? data) as Record<string, unknown>;
          const input = count(usage.input_tokens);
          const output = count(usage.output_tokens);
          if (data.type === 'usage' && (input || output)) used = { input_tokens: input, output_tokens: output };
          else if (state.run) setRun({ tokens: state.run.tokens + input + output });
        }
      } else if (e.event === 'error') {
        const detail = data.error as { code?: string; message?: string } | undefined;
        report.error = { message: String(data.message ?? detail?.message ?? ''), code: detail?.code };
      } else if (e.event === 'end') {
        const status = (data.status as OdRunStatus | undefined) ?? (data.code === 0 ? 'succeeded' : 'failed');
        const task = data.strategyTask as { terminal?: boolean; activeRunId?: string; nextRunId?: string } | undefined;
        const next = task && task.terminal === false ? (task.activeRunId !== runId ? task.activeRunId : task.nextRunId) : undefined;
        ended = { status, next: next && next !== runId ? next : null };
      }
    };

    for (let quiet = 0; !ended && quiet < RECONNECTS; ) {
      const from = lastId;
      try {
        await engine.runEvents(runId, onEvent, from ? { after: from } : {});
      } catch {
        // A dropped connection is tried again; the run goes on in the engine.
      }
      if (ended) break;
      quiet = lastId !== from ? 0 : quiet + 1;
      await wait(500 * (quiet + 1));
    }
    if (!ended) {
      const run = await engine.run(runId);
      if (!terminal(run.status)) throw new OdError('down', 'the stream closed while the run was still going');
      ended = { status: run.status, next: null };
      if (run.error) report.error = { message: run.error, code: run.errorCode ?? undefined };
    }
    // The engine's totals, assigned inside the callback above.
    const reported = used as RunTokens | null;
    totals.input_tokens += reported?.input_tokens ?? 0;
    totals.output_tokens += reported?.output_tokens ?? 0;
    before.text += text;
    before.steps.push(...steps);
    return ended;
  }

  /** Streams a task to its end (it may span several runs), then settles it. */
  async function follow(firstRunId: string, messageId: string, agentName: string) {
    const reply = { text: '', steps: [] as string[] };
    const totals: RunTokens = { input_tokens: 0, output_tokens: 0 };
    const report: { error: { message: string; code?: string | undefined } | null } = { error: null };
    let runId = firstRunId;
    let ended: Ended;
    try {
      for (;;) {
        ended = await consume(runId, messageId, reply, totals, report);
        if (!ended.next) break;
        runId = ended.next;
        report.error = null;
        setRun({ runId });
        if (stopWanted) await cancel(runId);
      }
    } catch (error) {
      // The hold stays: the next read of this project settles it with what the engine recorded.
      set({ problem: { kind: 'engine', title: 'The connection to the run was lost', detail: sentence(said(error)) + ' Check that npm run app is still running, then reload.' } });
      return;
    }
    const tokens = totals.input_tokens || totals.output_tokens ? totals : undefined;
    setTurn(messageId, { text: replyText(reply.text), steps: reply.steps, status: ended.status, ...(tokens ? { tokens } : {}) });
    if (ended.status === 'failed') set({ problem: failure('run-failed', report.error, agentName) });
    await settle(settlement(messageId, tokens));
    if (ended.status !== 'succeeded') await keepVersions();
    await Promise.all([readUsage(), readFrames(true)]);
  }

  async function cancel(runId: string) {
    setRun({ phase: 'stopping' });
    try {
      await engine.cancelRun(runId);
    } catch (error) {
      setRun({ phase: 'working' });
      set({ problem: { kind: 'engine', title: 'Stop did not reach the engine', detail: sentence(said(error)) + ' Press Stop again.' } });
    }
  }

  const done = () => {
    busy = false;
    stopWanted = false;
    set({ run: null });
  };

  // ── Reading ──
  const turnOf = (m: OdMessage, names: Map<string, string>): ChatTurn => {
    const steps = (m.events ?? []).filter((e) => e.kind === 'tool_use').map((e) => stepOf(e.name ?? 'Tool', e.input));
    const tokens = storedTokens(m.events);
    return {
      id: m.id,
      role: m.role,
      text: m.role === 'assistant' ? replyText(m.content) : m.content,
      steps,
      ...(m.runStatus ? { status: m.runStatus } : {}),
      ...(m.agentId ? { agentName: names.get(m.agentId) ?? m.agentId } : {}),
      ...(tokens ? { tokens } : {}),
    };
  };

  /** Settles runs that are over: a window closed during a run leaves one open in the ledger. */
  async function settleLeftovers(messages: OdMessage[], active: OdRun[]) {
    if (active.length || busy) return;
    const holds = await ledger.activeRuns(projectId);
    for (const hold of holds) {
      if (busy) return;
      const message = messages.find((m) => m.id === hold.run_id);
      const tokens = storedTokens(message?.events);
      // Opened as a Hosted hold by an earlier version: sending its tokens would charge them.
      if (hold.source === 'hosted') {
        const counted = tokens ? '; ' + tokens.input_tokens + ' input + ' + tokens.output_tokens + ' output tokens' : '';
        await settle(settlement(hold.run_id, undefined, 'held before local runs stopped costing credits' + counted));
      } else await settle(settlement(hold.run_id, tokens, message ? undefined : 'the run never started'));
    }
    if (holds.length) await readUsage();
  }

  async function join(run: OdRun) {
    const messageId = run.assistantMessageId;
    if (!messageId || busy) return;
    busy = true;
    const known = state.turns.find((t) => t.id === messageId);
    const agentName = known?.agentName ?? 'The agent';
    // The stream is read from its first event, so the reply starts empty again.
    set({
      turns: known
        ? state.turns.map((t) => (t.id === messageId ? { ...t, text: '', steps: [], status: 'running' as const } : t))
        : [...state.turns, { id: messageId, role: 'assistant', text: '', steps: [], status: 'running' }],
      run: { phase: 'working', runId: run.id, startedAt: run.createdAt ?? now(), step: '', agentName, tokens: 0 },
    });
    try {
      await follow(run.id, messageId, agentName);
    } finally {
      done();
    }
  }

  async function read() {
    try {
      const conversations = await engine.conversations(projectId);
      conversationId = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
      const messages = conversationId ? await engine.messages(projectId, conversationId) : [];
      const names = new Map<string, string>();
      if (messages.some((m) => m.agentId)) {
        await agentFor(false).catch(() => null);
        for (const a of (await agents?.catch(() => null))?.[0] ?? []) names.set(a.id, a.name);
      }
      set({ at: 'ready', failure: null, turns: messages.map((m) => turnOf(m, names)) });
      const [active] = await Promise.all([engine.activeRuns(projectId).catch(() => [] as OdRun[]), readFrames(), readUsage()]);
      const running = active.at(-1);
      if (running) void join(running);
      else {
        void settleLeftovers(messages, active).catch(() => {});
        // The last run ended badly while no page was watching it.
        const ending = messages.filter((m) => m.role === 'assistant').at(-1)?.runStatus;
        if (!busy && (ending === 'failed' || ending === 'canceled')) void keepVersions().then(() => readFrames(true));
      }
      void agentFor(false).catch(() => {});
    } catch (error) {
      loading = null;
      set({ at: 'failed', failure: said(error) });
    }
  }

  const load = () => {
    if (!loading) {
      if (state.at === 'failed') set({ at: 'loading', failure: null });
      loading = read();
    }
    return loading;
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    refresh: () => readFrames(true),
    async checkAgent() {
      try {
        const picked = await agentFor(true);
        if (!picked.problem && state.problem?.kind.startsWith('agent-')) set({ problem: null });
      } catch {
        // The next send reports it.
      }
    },
    async send(text, sendOptions = {}) {
      const prompt = text.trim();
      if (!prompt || busy) return false;
      busy = true;
      stopWanted = false;
      set({ problem: null, run: { phase: 'reserving', runId: null, startedAt: now(), step: '', agentName: state.agent?.name ?? 'The agent', tokens: 0 } });
      try {
        await load();
        if (state.at !== 'ready') return false;
        let picked;
        try {
          picked = await agentFor(false);
          // Installed or signed in since the last look.
          if (picked.problem) picked = await agentFor(true);
          if (picked.problem) {
            set({ problem: picked.problem });
            return false;
          }
          conversationId ??= (await engine.createConversation(projectId)).id;
        } catch (error) {
          set({ problem: { kind: 'engine', title: 'The engine is not answering', detail: sentence(said(error)) + ' Check that npm run app is still running, then send again.' } });
          return false;
        }
        const agent = picked.agent;
        setRun({ agentName: agent.name });
        let design: string | null = null;
        if (options.instructions && !prompt.startsWith('[spekin:')) {
          try {
            design = await options.instructions();
          } catch (error) {
            // A run that ignored the accepted design system would draw the wrong thing.
            set({ problem: { kind: 'ledger', title: 'The design system could not be read', detail: sentence(said(error)) + ' Check that npm run app is still running, then send again.' } });
            return false;
          }
        }
        const userId = newId();
        const messageId = newId();
        try {
          await ledger.reserve(projectId, { run_id: messageId, person_id: PERSON, idempotency_key: messageId, estimate: NO_HOLD, source: SOURCE });
        } catch (error) {
          set({
            problem: { kind: 'ledger', title: 'The run could not be recorded', detail: sentence(said(error)) + ' Check that npm run app is still running, then send again.' },
          });
          return false;
        }
        const before = state.turns;
        set({
          turns: [
            ...before,
            { id: userId, role: 'user', text: prompt, steps: [] },
            { id: messageId, role: 'assistant', text: '', steps: [], status: 'queued', agentName: agent.name },
          ],
        });
        setRun({ phase: 'starting' });
        void readUsage();
        // What Spekin added for one run is not part of the conversation a later run reads.
        const earlier = transcript(before.map((t) => (t.role === 'user' ? { ...t, text: withoutInstructions(t.text) } : t)));
        // The latest turn as the agent gets it: a resumed session is sent this alone.
        const asked = sendOptions.context ? prompt + '\n\n' + sendOptions.context : prompt;
        let runId: string;
        try {
          const created = await engine.startRun({
            agentId: agent.id,
            projectId,
            conversationId,
            message: (earlier ? earlier + '\n\n' : '') + transcript([{ role: 'user', text: asked }]),
            currentPrompt: asked,
            ...(earlier ? { priorTranscript: earlier } : {}),
            userMessageId: userId,
            assistantMessageId: messageId,
            clientRequestId: messageId,
            sessionMode: 'design',
            ...(design ? { systemPrompt: design } : {}),
            ...(sendOptions.attachments?.length ? { attachments: sendOptions.attachments } : {}),
            ...(sendOptions.comments?.length ? { commentAttachments: sendOptions.comments } : {}),
          });
          runId = created.runId;
        } catch (error) {
          setTurn(messageId, { status: 'failed' });
          set({
            problem:
              error instanceof OdError && error.kind === 'down'
                ? { kind: 'engine', title: 'The engine is not answering', detail: sentence(error.message) + ' Check that npm run app is still running, then send again.' }
                : failure('start-failed', { message: said(error), code: error instanceof OdError ? error.code : undefined }, agent.name),
          });
          await settle(settlement(messageId, undefined, 'the run did not start'));
          await readUsage();
          return true;
        }
        setRun({ runId });
        if (stopWanted) await cancel(runId);
        await follow(runId, messageId, agent.name);
        return true;
      } finally {
        done();
      }
    },
    async stop() {
      if (!busy) return;
      stopWanted = true;
      const runId = state.run?.runId;
      if (runId) await cancel(runId);
      else setRun({ phase: 'stopping' });
    },
  };
}

// ── The app's own chats ──

const ledger: ChatLedger = {
  usage: (id) => fetchUsage(id),
  activeRuns: (id) => fetchActiveRuns(id),
  reserve: (id, request) => reserveRun(id, request),
  settle: (id, request) => settleRun(id, request),
};

const chats = new Map<string, LiveChat>();
let lastKnownAgent: AgentInfo | null = null;

/** One chat per project for as long as the page lives, so a run goes on across screens. */
export function liveChat(projectId: string): LiveChat {
  let chat = chats.get(projectId);
  if (!chat) {
    chat = createLiveChat(projectId, {
      engine: { ...odRunClient, agents: (opts) => odClient.agents(opts) },
      ledger,
      instructions: async () => designInstructions(await fetchDesignSystem(projectId)),
      initialAgent: lastKnownAgent,
    });
    chats.set(projectId, chat);
  }
  return chat;
}

/**
 * Re-runs agent detection after Settings > AI & Models is saved (audit 15 Dec, Issue 2):
 * forces a fresh probe on the server and updates every active project chat.
 */
export async function refreshAllLiveChats(): Promise<AgentInfo[] | null> {
  lastKnownAgent = null;
  let detected: AgentInfo[] | null = null;
  try {
    detected = await odClient.agents({ fresh: true });
    const choice = await odRunClient.agentChoice().catch(() => null);
    const picked = pickAgent(detected, choice);
    if (picked.agent) lastKnownAgent = picked.agent;
  } catch {
    // Individual chats report engine errors if it is offline.
  }
  await Promise.all([...chats.values()].map((c) => c.checkAgent().catch(() => undefined)));
  return detected;
}

// OpenDesign's Home hands its request to the project screen this way (`od:auto-send-first:<id>`).
const autoSendKey = (projectId: string) => 'spk:auto-send-first:' + projectId;
export function markAutoSend(projectId: string): void {
  try {
    sessionStorage.setItem(autoSendKey(projectId), '1');
  } catch {
    // Without storage the user presses Send in the project instead.
  }
}
/** True once: the first screen to ask sends the idea. */
export function takeAutoSend(projectId: string): boolean {
  try {
    const marked = sessionStorage.getItem(autoSendKey(projectId)) === '1';
    sessionStorage.removeItem(autoSendKey(projectId));
    return marked;
  } catch {
    return false;
  }
}
