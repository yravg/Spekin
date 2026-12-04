// OD-B5: which /od calls the live app's proxy sends to Spekin's Rust server when
// SPEKIN_ENGINE_ROUTES=rust (od-app/engine-routes.ts). Everything else stays with OpenDesign's daemon.
import { describe, expect, it } from 'vitest';
import { engineRoutes, rustCandidate, rustUrl, type RouteRequest } from '../od-app/engine-routes';

const HOST = '127.0.0.1:5173';
const req = (method: string, url: string, headers: Record<string, string> = {}): RouteRequest => ({ method, url, headers: { host: HOST, ...headers } });
const to = (method: string, url: string, headers?: Record<string, string>) => rustCandidate(req(method, url, headers))?.url ?? 'daemon';
const P = '/od/api/projects/p-1';

describe('the switch', () => {
  it('is daemon unless it says rust, and refuses any other word', () => {
    expect(engineRoutes(undefined)).toBe('daemon');
    expect(engineRoutes('')).toBe('daemon');
    expect(engineRoutes('daemon')).toBe('daemon');
    expect(engineRoutes('rust')).toBe('rust');
    expect(() => engineRoutes('Rust ')).toThrow(/SPEKIN_ENGINE_ROUTES/);
  });
});

describe('what goes to Rust: reads of the ported groups and preview renewal', () => {
  it.each([
    ['GET', '/od/api/health'],
    // OD-B6: Rust asks each CLI for its models as the daemon does.
    ['GET', '/od/api/agents'],
    ['GET', '/od/api/agents?stream=1'],
    ['GET', P],
    ['GET', P + '?ensureDir=1'],
    ['GET', P + '/workspace-scope'],
    ['GET', P + '/tabs'],
    ['GET', P + '/files'],
    ['GET', P + '/files?since=5'],
    ['GET', P + '/files/screens/gate.html'],
    ['GET', P + '/files/index.html/versions?bootstrap=0'],
    ['GET', P + '/files/index.html/versions/v-1'],
    ['GET', P + '/raw/index.html'],
    ['HEAD', P + '/raw/a%20b/c.png'],
    ['GET', P + '/raw/index.html?odPreviewBridge=selection'],
    ['GET', P + '/folders'],
    ['GET', P + '/search?q=gate'],
    ['GET', P + '/preview-url?file=index.html'],
    ['GET', P + '/preview/s-1/index.html'],
    ['HEAD', P + '/preview/s-1/a/b.css'],
    ['POST', P + '/preview/s-1/renew'],
    // OD-B7: a project's conversations, their messages, cards and comments.
    ['GET', P + '/conversations'],
    ['GET', P + '/conversations/c-1/messages'],
    ['GET', P + '/conversations/c-1/messages/m-1/artifacts'],
    ['GET', P + '/conversations/c-1/comments'],
    // OD-B8: a project's run list, a run's status and its event replay.
    ['GET', '/od/api/runs?projectId=p-1'],
    ['GET', '/od/api/runs?projectId=p-1&conversationId=c-1&status=active'],
    ['GET', '/od/api/runs/r-1'],
    ['GET', '/od/api/runs/r-1/events'],
    ['GET', '/od/api/runs/r-1/events?after=12'],
  ])('%s %s', (method, url) => expect(to(method, url)).toBe(url));

  it('a bridged page\'s own base, which has no /od, gets one', () => {
    expect(to('GET', '/api/projects/p-1/preview/s-1/style.css')).toBe('/od/api/projects/p-1/preview/s-1/style.css');
    expect(to('POST', '/api/projects/p-1/preview/s-1/renew')).toBe('/od/api/projects/p-1/preview/s-1/renew');
    expect(to('GET', '/api/projects/p-1/files')).toBe('daemon');
    expect(to('GET', '/api/projects/p-1')).toBe('daemon');
  });
});

describe('what stays with the daemon', () => {
  it.each([
    // Every change: the daemon is the one writer, so there is one lock over files and records.
    ['POST', '/od/api/projects'],
    ['PATCH', P],
    ['DELETE', P],
    ['PUT', P + '/tabs'],
    ['POST', P + '/files'],
    ['POST', P + '/upload'],
    ['POST', P + '/folders'],
    ['DELETE', P + '/folders'],
    ['POST', P + '/files/rename'],
    ['DELETE', P + '/files/index.html'],
    ['DELETE', P + '/raw/index.html'],
    ['POST', P + '/files/index.html/versions'],
    ['POST', P + '/files/index.html/versions/v-1/restore'],
    // A read that writes: without bootstrap=0 the first version is made.
    ['GET', P + '/files/index.html/versions'],
    ['GET', P + '/files/index.html/versions?bootstrap=1'],
    // Needs what is not ported: run statuses, workspaces, plugins, other preview kinds.
    ['GET', '/od/api/projects'],
    ['GET', P + '/share-state'],
    ['GET', P + '/files/deck.pptx/preview'],
    ['GET', P + '/powered/index.html'],
    ['GET', P + '/text-preview/a.txt'],
    ['GET', P + '/comment-identities'],
    // OD-B7: every change to the talk is the daemon's, because its runs write there.
    ['POST', P + '/conversations'],
    ['PATCH', P + '/conversations/c-1'],
    ['DELETE', P + '/conversations/c-1'],
    ['PUT', P + '/conversations/c-1/messages/m-1'],
    ['POST', P + '/conversations/c-1/messages/m-1/feedback'],
    ['POST', P + '/conversations/c-1/comments'],
    ['POST', P + '/conversations/c-1/comments/pull'],
    ['PATCH', P + '/conversations/c-1/comments/k-1'],
    ['DELETE', P + '/conversations/c-1/comments/k-1'],
    ['PATCH', P + '/conversations/c-1/comments/k-1/anchor'],
    ['PATCH', P + '/conversations/c-1/comments/k-1/reorder'],
    // Paths under a conversation that are not ported reads.
    ['HEAD', P + '/conversations'],
    ['GET', P + '/conversations/c-1'],
    ['GET', P + '/conversations/c-1/messages/m-1'],
    ['GET', P + '/conversations/c-1/messages/m-1/feedback'],
    ['GET', P + '/conversations/c-1/comments/k-1'],
    ['GET', P + '/conversations/c-1/messages/m-1/artifacts/a-1'],
    ['GET', P + '/conversations/c-1/export'],
    ['GET', P + '/comments/read'],
    ['GET', P + '/export/zip'],
    // Only the agent list is a ported read; its actions and anything under it are the daemon's.
    ['HEAD', '/od/api/agents'],
    ['POST', '/od/api/agents'],
    ['POST', '/od/api/agents/antigravity/oauth-launch'],
    ['POST', '/od/api/agents/deepseek-harness/companion/install'],
    ['GET', '/od/api/agents/claude'],
    // OD-B8: starting, stopping and steering a run, and the lists only the daemon's memory knows.
    ['GET', '/od/api/runs'],
    ['GET', '/od/api/runs?conversationId=c-1'],
    ['GET', '/od/api/runs?projectId='],
    ['GET', '/od/api/runs?projectId=p-1&projectId=p-2'],
    ['GET', '/od/api/runs?projectId=p-1&after=1'],
    ['HEAD', '/od/api/runs/r-1'],
    ['POST', '/od/api/runs'],
    ['POST', '/od/api/runs/r-1/cancel'],
    ['POST', '/od/api/runs/r-1/steer'],
    ['GET', '/od/api/runs/active-count'],
    ['GET', '/od/api/runs/r-1?workspaceId=w'],
    ['GET', '/od/api/runs/r-1/events/more'],
    ['GET', '/od/api/runs/r-1/agui'],
    ['GET', '/od/api/runs/r-1/result-package'],
    ['GET', '/od/api/runs/by-plugin-workflow/w-1'],
    ['GET', '/od/api/runs/%2e%2e'],
    ['GET', '/od/api/runs/r%2F1/events'],
    ['GET', '/od/api/run-notices'],
    ['POST', '/od/api/chat'],
    ['GET', '/od/api/design-systems'],
    ['GET', '/od/api/plugins'],
    ['GET', '/od/api/app-config'],
    ['GET', '/od/api/version'],
    ['OPTIONS', P + '/preview/s-1/renew'],
    // Paths the two servers could read differently.
    ['GET', P + '/'],
    ['GET', P + '/raw/'],
    ['GET', P + '/raw/../p-2/index.html'],
    ['GET', P + '/files/%2e%2e/x'],
    ['GET', '/od/api/projects/%ZZ/files'],
    ['GET', '/od/artifacts/x'],
    ['GET', '/api/health'],
  ])('%s %s', (method, url) => expect(to(method, url)).toBe('daemon'));

  it('anything speaking for a workspace', () => {
    expect(to('GET', P + '/raw/index.html?workspaceId=w&workspaceMemberId=m')).toBe('daemon');
    expect(to('GET', P + '/files?workspaceMemberId=m')).toBe('daemon');
    expect(to('GET', P, { 'x-od-workspace-id': 'w' })).toBe('daemon');
    expect(to('GET', '/od/api/health', { 'x-od-workspace-type': 'team' })).toBe('daemon');
  });

  it('the bracket spelling of the bridge, which Rust does not read', () => {
    expect(to('GET', P + '/raw/index.html?odPreviewBridge[]=selection')).toBe('daemon');
    expect(to('GET', P + '/raw/index.html?odPreviewBridge%5B%5D=selection')).toBe('daemon');
  });
});

describe('origins stay the daemon\'s to judge', () => {
  it('only the app\'s own origin, or none, goes to Rust', () => {
    expect(to('GET', P + '/files', { origin: 'http://' + HOST })).toBe(P + '/files');
    for (const origin of ['https://example.invalid', 'http://localhost:3000', 'http://127.0.0.1:4000', 'null']) {
      expect(to('GET', P + '/files', { origin })).toBe('daemon');
      expect(to('GET', P + '/raw/index.html', { origin })).toBe('daemon');
    }
  });

  it('a sandboxed preview frame (origin null) reads its preview scope from Rust, and nothing else', () => {
    expect(to('GET', P + '/preview/s-1/a.css', { origin: 'null' })).toBe(P + '/preview/s-1/a.css');
    expect(to('POST', P + '/preview/s-1/renew', { origin: 'null' })).toBe('daemon');
  });

  it('a request sent by a powered preview stays with the daemon, which refuses it', () => {
    const referer = 'http://od-0123456789abcdef.localhost:8790/api/projects/p-1/powered/index.html';
    expect(to('GET', P + '/raw/index.html', { referer })).toBe('daemon');
    expect(to('GET', P + '/raw/index.html', { referer: 'http://' + HOST + '/p/p-1' })).toBe(P + '/raw/index.html');
  });
});

describe('a project\'s calls go to Rust only when Rust says it serves them', () => {
  const ask = (answer: () => { ok: boolean; json: () => Promise<unknown> }) => {
    const asked: string[] = [];
    return { asked, api: 'http://api', fetch: async (url: string) => (asked.push(url), answer()) };
  };
  const yes = () => ({ ok: true, json: async () => ({ served: true }) });

  it('asks about the project, and about the preview scope it names', async () => {
    const d = ask(yes);
    expect(await rustUrl(req('GET', P + '/files'), d)).toBe(P + '/files');
    expect(await rustUrl(req('GET', '/api/projects/p%201/preview/s%2B1/a.css'), d)).toBe('/od/api/projects/p%201/preview/s%2B1/a.css');
    expect(d.asked).toEqual(['http://api/od/api/spekin/served?project=p-1', 'http://api/od/api/spekin/served?project=p%201&scope=s%2B1']);
  });

  it('asks about the conversation whose messages, cards or comments are read', async () => {
    const d = ask(yes);
    const talk = P + '/conversations/c%201';
    for (const url of [talk + '/messages', talk + '/messages/m-1/artifacts', talk + '/comments']) {
      expect(await rustUrl(req('GET', url), d)).toBe(url);
    }
    expect(await rustUrl(req('GET', P + '/conversations'), d)).toBe(P + '/conversations');
    const about = 'http://api/od/api/spekin/served?project=p-1';
    expect(d.asked).toEqual([about + '&conversation=c%201', about + '&conversation=c%201', about + '&conversation=c%201', about]);
  });

  // OD-B8: only Rust knows from the run's folder whether it can answer as the engine would.
  it('asks about the run, for its status or its replay, and about a project\'s run list', async () => {
    const d = ask(yes);
    expect(await rustUrl(req('GET', '/od/api/runs/r%201'), d)).toBe('/od/api/runs/r%201');
    expect(await rustUrl(req('GET', '/od/api/runs/r%201/events?after=3'), d)).toBe('/od/api/runs/r%201/events?after=3');
    const list = '/od/api/runs?projectId=p%201&conversationId=c-1&status=active';
    expect(await rustUrl(req('GET', list), d)).toBe(list);
    expect(d.asked).toEqual([
      'http://api/od/api/spekin/served-run?id=r%201&view=status',
      'http://api/od/api/spekin/served-run?id=r%201&view=events',
      'http://api/od/api/spekin/served-runs?projectId=p+1&conversationId=c-1&status=active',
    ]);
  });

  it('leaves a run to the daemon when Rust does not serve it', async () => {
    const no = () => ({ ok: true, json: async () => ({ served: false }) });
    for (const url of ['/od/api/runs/r-1', '/od/api/runs/r-1/events', '/od/api/runs?projectId=p-1']) {
      expect(await rustUrl(req('GET', url), ask(no))).toBeNull();
    }
  });

  it('health and the agent list need no project', async () => {
    const d = ask(yes);
    expect(await rustUrl(req('GET', '/od/api/health'), d)).toBe('/od/api/health');
    expect(await rustUrl(req('GET', '/od/api/agents?stream=1'), d)).toBe('/od/api/agents?stream=1');
    expect(d.asked).toEqual([]);
  });

  it('falls back to the daemon on any other answer', async () => {
    const answers = [
      () => ({ ok: true, json: async () => ({ served: false }) }),
      () => ({ ok: true, json: async () => ({}) }),
      () => ({ ok: false, json: async () => ({ served: true }) }),
      () => {
        throw new Error('Rust is down');
      },
    ];
    for (const answer of answers) expect(await rustUrl(req('GET', P), ask(answer))).toBeNull();
  });

  it('does not ask about what stays with the daemon', async () => {
    const d = ask(yes);
    expect(await rustUrl(req('POST', P + '/files'), d)).toBeNull();
    expect(d.asked).toEqual([]);
  });
});
