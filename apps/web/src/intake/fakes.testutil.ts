// Fakes shared by the live reference and style tests (card OD-A5).
import type { AcceptDesignRequest, AddReferenceRequest, ChooseTokenRequest, DesignView, DraftChoice, ListedReference, TokenState } from '@spekin/contracts';
import { ApiError } from '../data/api';
import { fakeChat, fakeEngine } from '../planning/fakes.testutil';
import { createLiveStyle, type StyleServer } from '../style/live-style';
import { createLiveReferences, type ReferencesServer } from './live-references';

export const MB = 1024 * 1024;

/** A file of a given size and type; its bytes are not what the browser checks. */
export function picked(name: string, size = 12, type = 'image/png'): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

export const reference = (name: string, batch = 'b-1', days_left = 30): ListedReference => ({
  path: 'references/' + name,
  name,
  mime: 'image/png',
  bytes: 2048,
  batch,
  sha256: name,
  added_at: 1,
  days_left,
});

/** The server: keeps what it was sent; `answers` refuses a file once, by name. */
export function referenceServer(kept: ListedReference[] = [], answers: Record<string, Error> = {}) {
  const sent: AddReferenceRequest[] = [];
  const removed: string[] = [];
  const view = () => ({ references: [...kept], max_bytes: 10 * MB, max_per_batch: 30, keep_days: 30 });
  const server: ReferencesServer = {
    list: async () => view(),
    remove: async (_id, path) => {
      removed.push(path);
      const name = path.slice(path.lastIndexOf('/') + 1);
      const refusal = answers['remove ' + name];
      if (refusal) {
        delete answers['remove ' + name];
        throw refusal;
      }
      kept.splice(kept.findIndex((r) => r.path === path), 1);
      return view();
    },
    add: async (_id, request) => {
      sent.push(request);
      const refusal = answers[request.name];
      if (refusal) {
        delete answers[request.name];
        throw refusal;
      }
      const made = reference(request.name, request.batch);
      kept.push(made);
      return made;
    },
  };
  return { server, sent, kept, removed };
}

export const refused = (status: number, message: string, code = 'x') => new ApiError('http', message, { url: 'x', status, code });

export function referencesWith(kept: ListedReference[] = [], answers: Record<string, Error> = {}) {
  const server = referenceServer(kept, answers);
  let batch = 0;
  const references = createLiveReferences('p-1', { server: server.server, newId: () => 'batch-' + ++batch, encode: async (file) => 'b64:' + file.name });
  return { references, server };
}

/** Colour values of the fictional style, built so no test file holds a raw hex colour. */
export const BLUE = '#' + '1f5fbf';
export const BLACK = '#' + '000000';
export const TOKENS: [string, string][] = [
  ['color.primary', BLUE],
  ['font.body', 'Inter, sans-serif'],
];
export const designMd = (tokens: [string, string][] = TOKENS, title = 'Design system') =>
  '# ' + title + '\n\n## Tokens\n\n| Token | Value | Use | Source |\n|---|---|---|---|\n' + tokens.map(([n, v]) => '| ' + n + ' | ' + v + ' | use | a.png |').join('\n') + '\n';

const rows = (text: string) => [...text.matchAll(/^\| ([a-z][a-z0-9.-]*) \| ([^|]+?) \|/gm)].map((m) => [m[1]!, m[2]!] as [string, string]);

/** A stand-in for the Rust rules, enough for the screens: states by comparing rows and choices. */
export function styleServer() {
  let accepted: { n: number; content: string } | null = null;
  const requests: AcceptDesignRequest[] = [];
  const choices: ChooseTokenRequest[] = [];
  const marks = new Map<string, DraftChoice>();
  const asTokens = (text: string) => rows(text).map(([name, value]) => ({ name, value, usage: 'use', source: 'a.png' }));
  const view = (draft: string | null): DesignView => {
    const had = new Map(rows(accepted?.content ?? ''));
    const kept = new Map<string, string>();
    const dropped = new Set<string>();
    const tokens = asTokens(draft ?? accepted?.content ?? '').flatMap((token) => {
      const held = had.get(token.name);
      const choice = marks.get(token.name + '|' + token.value) ?? null;
      const shown = (state: TokenState, value = token.value, was: string | null = null, chose = choice) => [{ token: { ...token, value }, state, accepted_value: was, choice: chose }];
      if (held === token.value) return shown('accepted', token.value, null, null);
      if (held === undefined) {
        if (choice !== 'dismiss') return shown(choice ? 'accepted' : 'inferred');
        dropped.add(token.name);
        return [];
      }
      if (choice === 'accept') return shown('accepted', token.value, held);
      kept.set(token.name, held);
      return choice ? shown('accepted', held) : shown('conflict', token.value, held);
    });
    const proposed =
      draft === null
        ? null
        : draft
            .split('\n')
            .filter((line) => !dropped.has(rows(line)[0]?.[0] ?? ''))
            .map((line) => {
              const [name, value] = rows(line)[0] ?? ['', ''];
              return kept.has(name) ? line.replace(value, kept.get(name)!) : line;
            })
            .join('\n');
    return { accepted: accepted ? { ...accepted, tokens: asTokens(accepted.content) } : null, tokens, proposed };
  };
  const server: StyleServer = {
    review: async (_id, request) => view(request.draft),
    choose: async (_id, request) => {
      choices.push(request);
      const found = rows(request.draft).find(([name]) => name === request.token);
      if (!found) throw refused(422, 'the draft has no token ' + request.token, 'unknown_token');
      marks.set(found.join('|'), request.choice);
      return view(request.draft);
    },
    accept: async (_id, request) => {
      requests.push(request);
      if (request.base !== (accepted?.n ?? 0)) throw refused(409, 'the design system moved on', 'stale_revision');
      accepted = { n: request.base + 1, content: view(request.draft).proposed! };
      return { ...accepted };
    },
  };
  return { server, requests, choices, accepted: () => accepted };
}

export function styleWith(files: Record<string, string> = {}, onSend?: (text: string) => Promise<boolean>) {
  const chat = fakeChat(onSend);
  const engine = fakeEngine({ ...files });
  const server = styleServer();
  const style = createLiveStyle('p-1', { engine: engine.engine, server: server.server, chat: chat.chat });
  return { style, chat, engine, server };
}