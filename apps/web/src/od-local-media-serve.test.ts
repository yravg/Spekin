// @ts-nocheck - a node test of a node file: this web tsconfig has no node types (see od-mount.test.ts)
import { createServer, request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SERVE = '../od-app/local-media-serve';
const { localMedia } = await import(/* @vite-ignore */ SERVE);

// OD-A13: /od-media/<host>/<path> answers from the vendored engine's own files, else with a placeholder
// picture, or "no content" for a clip. Nothing is fetched from anywhere.
let root = '';
let vendor = '';
let server;
let port = 0;
const put = (file, body) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'spk-media-'));
  vendor = join(root, 'engine');
  put(join(vendor, 'assets/prompt-templates/image/meranti.jpg'), 'JPEG');
  put(join(vendor, 'data/plugin-previews/example-meranti/0abc/preview.mp4'), 'MP4');
  put(join(vendor, 'data/plugin-previews/manifest.json'), '{}');
  put(join(root, 'outside.png'), 'SECRET');
  const handle = localMedia(vendor);
  server = createServer((req, res) => handle(req, res, () => { res.statusCode = 418; res.end('next'); }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

const ask = (path, headers = {}, method = 'GET') =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });

describe('/od-media', () => {
  it("serves the engine's own copy of a file its catalogue names on GitHub or its asset host", async () => {
    const picture = await ask('/od-media/raw.githubusercontent.com/nexu-io/open-design/main/assets/prompt-templates/image/meranti.jpg', { 'sec-fetch-dest': 'image' });
    expect([picture.status, picture.headers['content-type'], picture.body]).toEqual([200, 'image/jpeg', 'JPEG']);
    const clip = await ask('/od-media/repo-assets.open-design.ai/plugin-previews/example-meranti/0abc/preview.mp4', { 'sec-fetch-dest': 'video' });
    expect([clip.status, clip.headers['content-type'], clip.body]).toEqual([200, 'video/mp4', 'MP4']);
  });

  it('draws a placeholder for a picture it does not have', async () => {
    for (const [path, headers] of [
      ['/od-media/repo-assets.open-design.ai/plugin-previews/example-meranti/0abc/poster.jpg', { 'sec-fetch-dest': 'image' }],
      ['/od-media/pbs.twimg.com/media/x', { 'sec-fetch-dest': 'image' }],
      ['/od-media/cms-assets.youmind.com/a.webp', {}],
      ['/od-media/raw.githubusercontent.com/someone-else/repo/main/assets/prompt-templates/image/meranti.jpg', {}],
    ]) {
      const r = await ask(path, headers);
      expect([path, r.status, r.headers['content-type']]).toEqual([path, 200, 'image/svg+xml']);
      expect(r.body).toContain('Preview not on this computer');
      expect(r.body).not.toMatch(/(href|src)=|url\(|<script/);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
    }
  });

  it('answers "no content" for a clip or sound it does not have, so the screen keeps its poster', async () => {
    for (const [path, headers] of [
      ['/od-media/static.heygen.ai/a.mp4', {}],
      ['/od-media/github.com/user-attachments/assets/1234', { 'sec-fetch-dest': 'video' }],
      ['/od-media/cdn.jsdelivr.net/a.mp3', { 'sec-fetch-dest': 'audio' }],
    ]) {
      const r = await ask(path, headers);
      expect([path, r.status, r.body]).toEqual([path, 204, '']);
    }
  });

  it('never reads outside the engine folder, or a file that is not a picture, clip or sound', async () => {
    for (const path of [
      '/od-media/raw.githubusercontent.com/nexu-io/open-design/main/..%2Foutside.png',
      '/od-media/raw.githubusercontent.com/nexu-io/open-design/main/%2e%2e/outside.png',
      '/od-media/repo-assets.open-design.ai/plugin-previews/..%2F..%2F..%2Foutside.png',
      '/od-media/repo-assets.open-design.ai/plugin-previews/manifest.json',
      '/od-media/repo-assets.open-design.ai/plugin-previews/%E0%A4%A',
    ]) {
      const r = await ask(path, { 'sec-fetch-dest': 'image' });
      expect([path, r.body.includes('SECRET'), r.body === '{}', r.status]).toEqual([path, false, false, 200]);
      expect(r.headers['content-type']).toBe('image/svg+xml');
    }
  });

  it('leaves every other path and method to the rest of the server', async () => {
    expect((await ask('/od/api/plugins')).status).toBe(418);
    expect((await ask('/od-mediax/a.png')).status).toBe(418);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) expect((await ask('/od-media/x/a.png', {}, method)).status, method).toBe(418);
  });

  it('answers HEAD like GET, without a body', async () => {
    const own = await ask('/od-media/raw.githubusercontent.com/nexu-io/open-design/main/assets/prompt-templates/image/meranti.jpg', {}, 'HEAD');
    expect([own.status, own.headers['content-type'], own.body]).toEqual([200, 'image/jpeg', '']);
    const none = await ask('/od-media/pbs.twimg.com/media/x', { 'sec-fetch-dest': 'image' }, 'HEAD');
    expect([none.status, none.headers['content-type'], none.body]).toEqual([200, 'image/svg+xml', '']);
  });

  it('keeps an address to the folder it names: no other folder of the engine, no link out of it', async () => {
    // The asset host's previews live in data/plugin-previews; ".." from there must not reach the rest of the checkout.
    const sibling = await ask('/od-media/repo-assets.open-design.ai/plugin-previews/..%2F..%2Fassets/prompt-templates/image/meranti.jpg', { 'sec-fetch-dest': 'image' });
    expect([sibling.status, sibling.headers['content-type'], sibling.body.includes('JPEG')]).toEqual([200, 'image/svg+xml', false]);
    // A link inside the folder to a file outside the engine, or to a file that is not a picture.
    const links = join(vendor, 'data/plugin-previews/links');
    mkdirSync(links, { recursive: true });
    symlinkSync(join(root, 'outside.png'), join(links, 'out.png'));
    symlinkSync(join(vendor, 'data/plugin-previews/manifest.json'), join(links, 'manifest.png'));
    for (const name of ['out.png', 'manifest.png']) {
      const r = await ask('/od-media/repo-assets.open-design.ai/plugin-previews/links/' + name, { 'sec-fetch-dest': 'image' });
      expect([name, r.status, r.headers['content-type'], r.body.includes('SECRET'), r.body === '{}']).toEqual([name, 200, 'image/svg+xml', false, false]);
    }
    // A NUL byte never reaches the file system.
    const nul = await ask('/od-media/repo-assets.open-design.ai/plugin-previews/example-meranti/0abc/preview.mp4%00.png', { 'sec-fetch-dest': 'image' });
    expect([nul.status, nul.headers['content-type']]).toEqual([200, 'image/svg+xml']);
  });
});
