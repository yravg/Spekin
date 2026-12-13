// OD-A3: the engine's run, stream, stop and file routes, as OpenDesign's own web app calls them.
import { describe, expect, it } from 'vitest';
import { createOdRunClient, parseSseFrame, type OdRunEvent } from './od-run';
import { OdError } from './od';

type Call = { url: string; method: string; body: unknown };

function fake(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const call = { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return answer(call);
  };
  return { calls, client: createOdRunClient(fetchImpl, '/od') };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** A stream cut into the given chunks, as the network delivers it. */
const stream = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

describe('parseSseFrame', () => {
  it('reads the event name, id and JSON data, and ignores comments', () => {
    expect(parseSseFrame('id: 4\nevent: agent\ndata: {"type":"text_delta","delta":"Hi"}')).toEqual({
      id: '4',
      event: 'agent',
      data: { type: 'text_delta', delta: 'Hi' },
    });
    expect(parseSseFrame(': keepalive')).toBeNull();
    expect(parseSseFrame('event: agent\ndata: not json')).toBeNull();
  });
});

describe('createOdRunClient', () => {
  it('starts a run with a JSON POST to /api/runs', async () => {
    const { client, calls } = fake(() => json({ runId: 'r-1', conversationId: 'c-1' }, 202));
    const started = await client.startRun({ agentId: 'claude', projectId: 'p', conversationId: 'c-1', message: '## user\nHi', currentPrompt: 'Hi' });
    expect(started.runId).toBe('r-1');
    expect(calls[0]).toMatchObject({ url: '/od/api/runs', method: 'POST' });
    expect(calls[0]!.body).toMatchObject({ agentId: 'claude', currentPrompt: 'Hi' });
  });

  it('keeps the error code of a refused run so the screen can say what to do', async () => {
    const { client } = fake(() => json({ error: { code: 'AGENT_UNAVAILABLE', message: 'agent has no binary' } }, 400));
    const error = await client.startRun({ agentId: 'x', projectId: 'p', conversationId: 'c', message: 'm', currentPrompt: 'm' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OdError);
    expect(error).toMatchObject({ kind: 'refused', status: 400, code: 'AGENT_UNAVAILABLE', message: 'agent has no binary' });
  });

  it('hands over every event of a stream, however the bytes are cut, and resumes after an id', async () => {
    const { client, calls } = fake(() =>
      stream(['id: 1\nevent: start\ndata: {"bin":"claude"}\n\n: keep', 'alive\n\nid: 2\nevent: agent\ndata: {"type":"text_', 'delta","delta":"Hi"}\r\n\r\nid: 3\nevent: end\ndata: {"status":"succeeded","code":0}\n\n']),
    );
    const seen: OdRunEvent[] = [];
    await client.runEvents('r 1', (e) => seen.push(e), { after: '7' });
    expect(calls[0]!.url).toBe('/od/api/runs/r%201/events?after=7');
    expect(seen.map((e) => e.event)).toEqual(['start', 'agent', 'end']);
    expect(seen[1]!.data).toEqual({ type: 'text_delta', delta: 'Hi' });
  });

  it('stops a run with POST /api/runs/:id/cancel', async () => {
    const { client, calls } = fake(() => json({ ok: true }));
    await client.cancelRun('r-1');
    expect(calls[0]).toMatchObject({ url: '/od/api/runs/r-1/cancel', method: 'POST' });
  });

  it('reads conversations, messages, active runs, files and a file revision', async () => {
    const { client, calls } = fake(({ url }) => {
      if (url.endsWith('/conversations')) return json({ conversations: [{ id: 'c-1', projectId: 'p', title: null, createdAt: 1, updatedAt: 1 }] });
      if (url.endsWith('/messages')) return json({ messages: [{ id: 'm', role: 'user', content: 'Hi' }] });
      if (url.startsWith('/od/api/runs?')) return json({ runs: [{ id: 'r', status: 'running', conversationId: 'c-1', assistantMessageId: 'a' }] });
      if (url.endsWith('/files')) return json({ files: [{ name: 'a/index.html', path: 'a/index.html', type: 'file', kind: 'html', size: 3, mtime: 5 }] });
      return json({ file: {}, versions: [{ version: 1, current: false }, { version: 2, current: true }] });
    });
    expect((await client.conversations('p'))[0]!.id).toBe('c-1');
    expect((await client.messages('p', 'c-1'))[0]!.content).toBe('Hi');
    expect((await client.activeRuns('p'))[0]!.assistantMessageId).toBe('a');
    expect((await client.files('p'))[0]!.name).toBe('a/index.html');
    expect(await client.fileRevision('p', 'a/index.html')).toBe(2);
    expect(calls.map((c) => c.url)).toEqual([
      '/od/api/projects/p/conversations',
      '/od/api/projects/p/conversations/c-1/messages',
      '/od/api/runs?projectId=p&status=active',
      '/od/api/projects/p/files',
      // A passive read: the engine must not create a version because the app looked.
      '/od/api/projects/p/files/a/index.html/versions?bootstrap=0',
    ]);
  });

  it('takes a preview address only inside this project', async () => {
    const good = fake(() => json({ url: '/api/projects/p/preview/scope-123456/index.html', expiresAt: 9 }));
    expect(await good.client.previewUrl('p', 'index.html')).toEqual({ src: '/od/api/projects/p/preview/scope-123456/index.html', expiresAt: 9 });
    expect(good.calls[0]!.url).toBe('/od/api/projects/p/preview-url?file=index.html');
    const bad = fake(() => json({ url: 'https://elsewhere.example/x', expiresAt: 9 }));
    await expect(bad.client.previewUrl('p', 'index.html')).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('reads and saves the agent the user picked in the engine settings', async () => {
    const { client, calls } = fake(({ method }) => json({ config: method === 'GET' ? { agentId: 'codex' } : {} }));
    expect(await client.agentChoice()).toBe('codex');
    await client.chooseAgent('claude');
    expect(calls[1]).toMatchObject({ url: '/od/api/app-config', method: 'PUT', body: { agentId: 'claude' } });
  });
});

describe('keepFileVersion (OD-A3b): a version of what is on disk, for a run the engine recorded none for', () => {
  const base = '/od/api/projects/p/files/a/index.html/versions';
  const engineWith = (versions: unknown[], kept: string, disk: string) =>
    fake((call) => {
      if (call.url.includes('/raw/')) return new Response(disk);
      if (call.method === 'POST') return json({ version: { id: 'v-new', version: versions.length + 1, current: true } });
      if (call.url.endsWith('?bootstrap=0')) return json({ file: {}, versions });
      return json({ version: { id: 'v-2', version: 2, current: true }, content: kept });
    });
  const two = [{ id: 'v-1', version: 1, current: false }, { id: 'v-2', version: 2, current: true }];

  it('records nothing when the current version is what is on disk', async () => {
    const { client, calls } = engineWith(two, '<h1>same</h1>', '<h1>same</h1>');
    expect(await client.keepFileVersion('p', 'a/index.html')).toBe(2);
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(calls.map((c) => c.url)).toContain(base + '/v-2');
  });

  it('records the file as a new version when it changed', async () => {
    const { client, calls } = engineWith(two, '<h1>old</h1>', '<h1>new</h1>');
    expect(await client.keepFileVersion('p', 'a/index.html')).toBe(3);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([{ url: base, method: 'POST', body: { source: 'ai' } }]);
  });

  it('records the first version of a file that has none', async () => {
    const { client, calls } = engineWith([], '', '<h1>new</h1>');
    expect(await client.keepFileVersion('p', 'a/index.html')).toBe(1);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  it('is not misled by a byte order mark the text reader drops', async () => {
    const { client, calls } = engineWith(two, '\uFEFF<h1>same</h1>', '<h1>same</h1>');
    expect(await client.keepFileVersion('p', 'a/index.html')).toBe(2);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('fails on an answer that is not a version', async () => {
    const { client } = fake((call) => (call.method === 'POST' ? json({}) : json({ file: {}, versions: [] })));
    await expect(client.keepFileVersion('p', 'a/index.html')).rejects.toThrow(OdError);
  });
});

describe('drafts of a frame (OD-A4)', () => {
  const base = '/od/api/projects/p/files/a/index.html/versions';
  it('lists the versions the engine keeps, oldest first, without making any', async () => {
    const { client, calls } = fake(() => json({ file: {}, versions: [{ id: 'v-2', version: 2, current: true, source: 'ai', createdAt: 20 }, { id: 'v-1', version: 1, current: false }] }));
    expect(await client.fileVersions('p', 'a/index.html')).toEqual([
      { id: 'v-1', version: 1, current: false },
      { id: 'v-2', version: 2, current: true, source: 'ai', createdAt: 20 },
    ]);
    expect(calls).toEqual([{ url: base + '?bootstrap=0', method: 'GET', body: undefined }]);
  });
  it('reads the text of one version', async () => {
    const { client, calls } = fake(() => json({ version: { id: 'v-1', version: 1 }, content: '<h1>one</h1>' }));
    expect(await client.versionText('p', 'a/index.html', 'v-1')).toBe('<h1>one</h1>');
    expect(calls[0]!.url).toBe(base + '/v-1');
  });
  it('restores a version through the engine and resolves the new version number', async () => {
    const { client, calls } = fake(() => json({ file: {}, version: { id: 'v-3', version: 3, current: true } }));
    expect(await client.restoreVersion('p', 'a/index.html', 'v-1')).toBe(3);
    expect(calls[0]).toMatchObject({ url: base + '/v-1/restore', method: 'POST' });
  });
  it('writes a file through the engine', async () => {
    const { client, calls } = fake(() => json({ file: { name: 'a/index.html' } }));
    await client.writeFile('p', 'a/index.html', '<h1>x</h1>');
    expect(calls[0]).toEqual({ url: '/od/api/projects/p/files', method: 'POST', body: { name: 'a/index.html', content: '<h1>x</h1>' } });
  });
  it('fails on an answer that is not a version', async () => {
    const { client } = fake(() => json({}));
    await expect(client.versionText('p', 'a.html', 'v')).rejects.toThrow(OdError);
    await expect(client.restoreVersion('p', 'a.html', 'v')).rejects.toThrow(OdError);
    await expect(client.writeFile('p', 'a.html', 'x')).rejects.toThrow(OdError);
  });
});

describe('a page that can be picked from (OD-A4)', () => {
  const bridged = '<html><head><base href="/api/projects/p/preview/s/a/" data-od-project-preview-base></head><body><script data-od-url-selection-bridge></script></body></html>';
  it("takes the engine's own selection bridge and keeps its base behind the /od proxy", async () => {
    const { client, calls } = fake(() => new Response(bridged));
    expect(await client.pickablePage('p', 'a/index.html')).toContain('<base href="/od/api/projects/p/preview/s/a/"');
    expect(calls[0]!.url).toBe('/od/api/projects/p/raw/a/index.html?odPreviewBridge=selection&spkPageSize=1');
  });
  it('says so when the engine added no bridge, as it does for a very large page', async () => {
    const { client } = fake(() => new Response('<h1>big</h1>'));
    await expect(client.pickablePage('p', 'a.html')).rejects.toThrow(/cannot be picked/);
  });
});
