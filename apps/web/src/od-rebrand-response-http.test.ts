// @ts-nocheck - a node test of a node file: this web tsconfig has no node types (see od-local-media-serve.test.ts)
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const VITE_OD = '../vite-od';
const { odRebrandResponsesMiddleware } = await import(/* @vite-ignore */ VITE_OD);

// OD-C11: real HTTP server tests for odRebrandResponsesMiddleware.
async function withServer(handler, run, allowed = () => true) {
  const mw = odRebrandResponsesMiddleware({ allowed });
  const server = createServer((req, res) => mw(req, res, () => handler(req, res)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

describe('odRebrandResponsesMiddleware (real HTTP server)', () => {
  it('rebrands JSON responses, updates content-length, strips accept-encoding and preserves x-spekin-engine', async () => {
    let seenAcceptEncoding;
    await withServer(
      (req, res) => {
        seenAcceptEncoding = req.headers['accept-encoding'];
        const body = JSON.stringify({
          agents: [{ id: 'claude', authMessage: 'If OpenDesign was launched outside an interactive shell, retry.' }],
        });
        res.setHeader('x-spekin-engine', 'rust');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(body)) });
        res.end(body);
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents', { headers: { 'accept-encoding': 'gzip' } });
        expect(seenAcceptEncoding).toBeUndefined();
        expect(r.status).toBe(200);
        expect(r.headers.get('x-spekin-engine')).toBe('rust');
        const json = await r.json();
        expect(json.agents[0].authMessage).toBe('If Spekin was launched outside an interactive shell, retry.');
      },
    );
  });

  it('streams SSE responses with split multi-byte UTF-8 characters cleanly', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        const payload = Buffer.from(
          'event: agent\ndata: {"id":"antigravity","authMessage":"Run agy once — persists across OpenDesign runs."}\n\nevent: done\ndata: {}\n\n',
          'utf8',
        );
        // Split right in the middle of the 3-byte em-dash (—)
        const dashIdx = payload.indexOf(0xe2);
        res.write(payload.subarray(0, dashIdx + 1));
        res.write(payload.subarray(dashIdx + 1));
        res.end();
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents?stream=1');
        const text = await r.text();
        expect(text).toContain('Run agy once — persists across Spekin runs.');
        expect(text).not.toContain('OpenDesign');
        expect(text).toContain('event: done\ndata: {}\n\n');
      },
    );
  });

  it('rebrands 409 error JSON on /od/api/projects/*/share-state, leaves 200 /od/api/plugins untouched', async () => {
    await withServer(
      (req, res) => {
        if (req.url?.includes('share-state')) {
          res.writeHead(409, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'WORKSPACE_IDENTITY_REQUIRED', message: 'Sign in to OpenDesign Cloud.' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ plugins: [{ message: 'OpenDesign official plugin' }] }));
      },
      async (base) => {
        const err = await fetch(base + '/od/api/projects/p-1/share-state');
        expect(err.status).toBe(409);
        expect(await err.json()).toEqual({ error: 'WORKSPACE_IDENTITY_REQUIRED', message: 'Sign in to Spekin Cloud.' });

        const ok = await fetch(base + '/od/api/plugins');
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual({ plugins: [{ message: 'OpenDesign official plugin' }] });
      },
    );
  });

  it('passes through untouched when allowed() is false', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ agents: [{ id: 'claude', authMessage: 'OpenDesign untouched' }] }));
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents');
        expect((await r.json()).agents[0].authMessage).toBe('OpenDesign untouched');
      },
      () => false,
    );
  });

  it('passes through gzip-encoded upstream responses without corrupting them', async () => {
    const gz = gzipSync(Buffer.from(JSON.stringify({ agents: [{ id: 'claude', authMessage: 'OpenDesign gz' }] })));
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': String(gz.length) });
        res.end(gz);
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents');
        expect(r.status).toBe(200);
        expect((await r.json()).agents[0].authMessage).toBe('OpenDesign gz');
      },
    );
  });

  it('handles implicit headers (setHeader + end without writeHead, as http-proxy does) cleanly', async () => {
    await withServer(
      (_req, res) => {
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('x-spekin-engine', 'rust');
        res.end(JSON.stringify({ agents: [{ id: 'claude', authMessage: 'OpenDesign implicit header test.' }] }));
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents');
        expect(r.status).toBe(200);
        expect(r.headers.get('x-spekin-engine')).toBe('rust');
        expect((await r.json()).agents[0].authMessage).toBe('Spekin implicit header test.');
      },
    );
  });

  it('passes through HEAD requests untouched', async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json', 'x-spekin-engine': 'rust' });
        res.end();
      },
      async (base) => {
        const r = await fetch(base + '/od/api/agents', { method: 'HEAD' });
        expect(r.status).toBe(200);
        expect(r.headers.get('x-spekin-engine')).toBe('rust');
      },
    );
  });
});
