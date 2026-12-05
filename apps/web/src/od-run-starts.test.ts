import { describe, expect, it } from 'vitest';
import { engineRuns, isRunStart, startRun, type StartDeps } from '../od-app/run-starts';
import { rustCandidate } from '../od-app/engine-routes';

const reply = (status: number, body: unknown) => ({ ok: status < 300, status, headers: { get: () => 'application/json; charset=utf-8' }, text: async () => JSON.stringify(body) });

function deps(served: boolean | 'error') {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  const d: StartDeps = {
    api: 'http://api',
    od: 'http://od',
    fetch: async (url, init) => {
      calls.push({ url, body: init.body, headers: init.headers });
      if (url.endsWith('/served-run-start')) {
        if (served === 'error') throw new Error('down');
        return reply(200, { served });
      }
      return reply(202, { runId: url.startsWith('http://api') ? 'rust-run' : 'daemon-run' });
    },
  };
  return { d, calls };
}

describe('OD-B9 run starts', () => {
  it('reads the switch, daemon by default', () => {
    expect(engineRuns(undefined)).toBe('daemon');
    expect(engineRuns('rust')).toBe('rust');
    expect(() => engineRuns('both')).toThrow(/SPEKIN_ENGINE_RUNS/);
  });

  it('knows a run start from the other run calls', () => {
    expect(isRunStart('POST', '/od/api/runs')).toBe(true);
    expect(isRunStart('POST', '/od/api/runs?x=1')).toBe(true);
    expect(isRunStart('GET', '/od/api/runs')).toBe(false);
    expect(isRunStart('POST', '/od/api/runs/r1/cancel')).toBe(false);
    expect(isRunStart('POST', '/od/api/chat')).toBe(false);
  });

  it('sends a start Rust takes to Rust, with the same body', async () => {
    const { d, calls } = deps(true);
    const r = await startRun({ url: '/od/api/runs', headers: { host: 'x', origin: 'http://127.0.0.1:5411', 'content-type': 'application/json' }, body: '{"a":1}' }, d);
    expect(r.engine).toBe('rust');
    expect(calls.map((c) => c.url)).toEqual(['http://api/od/api/spekin/served-run-start', 'http://api/od/api/runs']);
    expect(calls[1]?.body).toBe('{"a":1}');
    expect(calls[1]?.headers.host).toBeUndefined();
    expect(calls[1]?.headers.origin).toBe('http://127.0.0.1:5411');
  });

  it('leaves every other start, and any doubt, to the daemon', async () => {
    for (const served of [false, 'error'] as const) {
      const { d, calls } = deps(served);
      const r = await startRun({ url: '/od/api/runs', headers: {}, body: '{}' }, d);
      expect(r.engine).toBe('daemon');
      expect(r.status).toBe(202);
      expect(calls.at(-1)?.url).toBe('http://od/api/runs');
    }
  });

  it('offers a stop to Rust only with SPEKIN_ENGINE_RUNS=rust', () => {
    const stop = { method: 'POST', url: '/od/api/runs/r1/cancel', headers: { host: '127.0.0.1:5411' } };
    expect(rustCandidate(stop, { runs: 'rust' })).toBeTruthy();
    expect(rustCandidate(stop)).toBeNull();
    expect(rustCandidate({ ...stop, url: '/od/api/runs' }, { runs: 'rust' })).toBeNull();
  });

  it('offers a steer to Rust only with SPEKIN_ENGINE_RUNS=rust (OD-B13)', () => {
    const steer = { method: 'POST', url: '/od/api/runs/r1/steer', headers: { host: '127.0.0.1:5411' } };
    expect(rustCandidate(steer, { runs: 'rust' })).toEqual({ url: '/od/api/runs/r1/steer', run: { id: 'r1', view: 'steer' } });
    expect(rustCandidate(steer)).toBeNull();
    expect(rustCandidate({ ...steer, url: '/od/api/runs/r1/steer/x' }, { runs: 'rust' })).toBeNull();
  });
});