import { describe, expect, it } from 'vitest';
import { OdError, createOdClient } from './od';

const reply = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

function clientWith(answer: (url: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  const client = createOdClient(async (url) => {
    asked.push(String(url));
    return answer(String(url));
  });
  return { client, asked };
}

const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as OdError);

describe('OpenDesign daemon client (OD-A1)', () => {
  it('reads health, version and the detected agents through the /od proxy', async () => {
    const { client, asked } = clientWith((url) =>
      url.endsWith('/health')
        ? reply({ ok: true, version: '0.27.3' })
        : url.endsWith('/version')
          ? reply({ version: { version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' } })
          : reply({ agents: [{ id: 'claude', name: 'Claude Code', bin: 'claude', available: true, version: '2.1.0', path: '/bin/claude' }] }),
    );
    expect((await client.health()).version).toBe('0.27.3');
    expect((await client.version()).platform).toBe('darwin');
    expect(await client.agents()).toEqual([{ id: 'claude', name: 'Claude Code', bin: 'claude', available: true, version: '2.1.0', path: '/bin/claude' }]);
    expect(asked).toEqual(['/od/api/health', '/od/api/version', '/od/api/agents']);
  });

  it('says the engine is down when nothing answers or the proxy cannot reach it', async () => {
    const offline = clientWith(() => Promise.reject(new TypeError('fetch failed')));
    expect(await failure(offline.client.agents())).toMatchObject({ kind: 'down' });
    for (const status of [500, 502, 504]) {
      const proxy = clientWith(() => reply('', status));
      expect(await failure(proxy.client.health())).toMatchObject({ kind: 'down', status });
    }
  });

  it("keeps the engine's own words when it refuses or fails a request", async () => {
    const refused = clientWith(() => reply({ error: 'Cross-origin requests are not allowed' }, 403));
    expect(await failure(refused.client.agents())).toMatchObject({ kind: 'refused', status: 403, message: 'Cross-origin requests are not allowed' });
    const broke = clientWith(() => reply({ error: { code: 'INTERNAL', message: 'probe failed' } }, 500));
    expect(await failure(broke.client.agents())).toMatchObject({ kind: 'refused', status: 500, message: 'probe failed' });
  });

  it('lists, reads and creates projects (OD-A2)', async () => {
    const project = { id: 'p-1', name: 'Yard', createdAt: 5, updatedAt: 6, skillId: null, designSystemId: null };
    const sent: { url: string; method: string; body: unknown; type: string | null }[] = [];
    const client = createOdClient(async (url, init) => {
      sent.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null, type: new Headers(init?.headers).get('content-type') });
      if (url.endsWith('/gone')) return reply({ error: { code: 'PROJECT_NOT_FOUND', message: 'not found' } }, 404);
      if (url.endsWith('/projects') && init?.method !== 'POST') return reply({ projects: [project] });
      return reply({ project, conversationId: 'c-1' });
    });
    expect(await client.projects()).toEqual([project]);
    expect(await client.project('p-1')).toEqual(project);
    expect(await client.project('gone')).toBeNull();
    expect(await client.createProject({ id: 'p-1', name: 'Yard', pendingPrompt: 'the idea' })).toEqual(project);
    expect(sent.map((s) => s.method + ' ' + s.url)).toEqual(['GET /od/api/projects', 'GET /od/api/projects/p-1', 'GET /od/api/projects/gone', 'POST /od/api/projects']);
    expect(sent[3]).toMatchObject({ type: 'application/json', body: { id: 'p-1', name: 'Yard', pendingPrompt: 'the idea', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } });
  });

  it('refuses a project list that is not the contract (OD-A2)', async () => {
    for (const body of [{ projects: 'none' }, { projects: [{ id: 'p-1' }] }]) {
      const { client } = clientWith(() => reply(body));
      expect(await failure(client.projects())).toMatchObject({ kind: 'invalid' });
    }
  });

  it('refuses an answer that is not the contract', async () => {
    for (const body of ['<!doctype html>', { agents: 'none' }, { agents: [{ name: 'no id' }] }]) {
      const { client } = clientWith(() => reply(body));
      expect(await failure(client.agents())).toMatchObject({ kind: 'invalid' });
    }
    const { client } = clientWith(() => reply({ ok: false }));
    expect(await failure(client.health())).toMatchObject({ kind: 'invalid' });
  });
});
