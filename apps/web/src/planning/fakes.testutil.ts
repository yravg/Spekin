// Fakes shared by the live planning tests (card OD-A7).
import type { AcceptedArtifact, PlanningArtifact, PlanningReport, PlanningView, Stage } from '@spekin/contracts';
import { ApiError } from '../data/api';
import type { ChatState, LiveChat } from '../data/chat';
import { createLivePlanning, type PlanningEngine, type PlanningServer } from './live-planning';

export const IDS = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'] as const;
const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
export const stages = (planning = 'Not started'): Stage[] =>
  IDS.map((id, i) => ({ id, n: '0' + (i + 1), name: NAMES[i]!, st: 'ring', text: i === 0 ? planning : 'Not started' }));

export const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

export function fakeChat(onSend?: (text: string) => Promise<boolean>) {
  let state: ChatState = { at: 'ready', failure: null, turns: [], run: null, problem: null, frames: [], takes: [], framesProblem: null, agent: null, usage: null };
  const listeners = new Set<() => void>();
  const change = (patch: Partial<ChatState>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const sent: string[] = [];
  const attached: (string[] | undefined)[] = [];
  const chat: LiveChat = {
    state: () => state,
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    load: async () => {},
    checkAgent: async () => {},
    refresh: async () => {},
    send: async (text, options) => {
      sent.push(text);
      attached.push(options?.attachments);
      return onSend ? onSend(text) : true;
    },
    stop: async () => {},
  };
  return { chat, change, sent, attached };
}

/** The engine's project folder: file name to text. */
export function fakeEngine(files: Record<string, string> = {}) {
  const mtimes: Record<string, number> = {};
  let clock = 1;
  const put = (name: string, text: string) => {
    files[name] = text;
    mtimes[name] = ++clock;
  };
  for (const name of Object.keys(files)) mtimes[name] = clock;
  const reads: string[] = [];
  const engine: PlanningEngine = {
    files: async () => Object.keys(files).map((name) => ({ name, kind: 'text', size: files[name]!.length, mtime: mtimes[name]! })),
    fileText: async (_id, name) => {
      reads.push(name);
      return files[name]!;
    },
  };
  return { engine, put, reads };
}

export function fakeServer(initialStages?: Stage[]) {
  const accepted: AcceptedArtifact[] = [];
  const reports: PlanningReport[] = [];
  const view = (): PlanningView => {
    const last = reports.at(-1);
    const next = initialStages
      ? initialStages
      : stages(last?.running ? 'In progress' : last?.drafts.length === 4 ? 'Ready for review' : 'Not started');
    return { stages: next, accepted: accepted.map((a) => ({ ...a })) };
  };
  const server: PlanningServer = {
    view: async () => view(),
    report: async (_id, report) => {
      reports.push(report);
      return view();
    },
    accept: async (_id, artifact: PlanningArtifact, request) => {
      const had = accepted.find((a) => a.artifact === artifact);
      if ((had?.n ?? 0) !== request.base) throw new ApiError('http', 'the artifact moved on', { url: 'x', status: 409, code: 'stale_revision' });
      const next = { artifact, n: request.base + 1, content: request.content };
      if (had) Object.assign(had, next);
      else accepted.push(next);
      return { n: next.n, content: next.content };
    },
  };
  return { server, accepted, reports };
}

export const FOUR = {
  'interview.md': '# Interview\n\n## Q1. Who is it for?\nAnswer: The planner.\nAssumption: One yard.\n',
  'decisions.md': '# Decision log\n\n## D-001: Weekly\nDecision: weekly.\n',
  'pitch.md': '# Pitch\n\nOne page of tonnage.\n',
  'spec.md': '# Specification\n\n### R-001: Weekly view\nThe system shall show tonnage.\n',
};

export function planningWith(
  files: Record<string, string> = {},
  onSend?: (text: string) => Promise<boolean>,
  initialStages?: Stage[],
) {
  const chat = fakeChat(onSend);
  const engine = fakeEngine({ ...files });
  const server = fakeServer(initialStages);
  const planning = createLivePlanning('p-1', { engine: engine.engine, server: server.server, chat: chat.chat });
  return { planning, chat, engine, server };
}
