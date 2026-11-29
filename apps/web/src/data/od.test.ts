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

  it('refuses an answer that is not the contract', async () => {
    for (const body of ['<!doctype html>', { agents: 'none' }, { agents: [{ name: 'no id' }] }]) {
      const { client } = clientWith(() => reply(body));
      expect(await failure(client.agents())).toMatchObject({ kind: 'invalid' });
    }
    const { client } = clientWith(() => reply({ ok: false }));
    expect(await failure(client.health())).toMatchObject({ kind: 'invalid' });
  });
});
