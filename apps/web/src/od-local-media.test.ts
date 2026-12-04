// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installLocalMedia, localMediaUrl, thisComputerOnly } from '../od-app/local-media';

// OD-A13: OpenDesign's catalogue names preview pictures and clips on other computers. On Spekin's OpenDesign
// page every picture, clip and sound address of another computer becomes an address of this app (/od-media/).

const PAGE = 'http://127.0.0.1:5173/community';
const TAIL = 'https://yard.tail1234.ts.net:8447/community';
const OUTSIDE = 'https://repo-assets.open-design.ai/plugin-previews/example-meranti/0abc/poster.jpg';
const LOCAL = '/od-media/repo-assets.open-design.ai/plugin-previews/example-meranti/0abc/poster.jpg';
// The style catalogue's thumbnails carry commas in the path.
const THUMB = 'https://repo-assets.open-design.ai/cdn-cgi/image/width=640,quality=75,format=auto/style-catalog/v1/a.webp';
const THUMB_LOCAL = '/od-media/repo-assets.open-design.ai/cdn-cgi/image/width=640,quality=75,format=auto/style-catalog/v1/a.webp';

describe('localMediaUrl', () => {
  it('turns an address of another computer into one of this app, without its query', () => {
    expect(localMediaUrl(OUTSIDE, PAGE)).toBe(LOCAL);
    expect(localMediaUrl(OUTSIDE, TAIL)).toBe(LOCAL);
    expect(localMediaUrl('//pbs.twimg.com/media/x?format=jpg&name=small', TAIL)).toBe('/od-media/pbs.twimg.com/media/x');
    expect(localMediaUrl('http://192.168.1.5:8080/a.png', PAGE)).toBe('/od-media/192.168.1.5:8080/a.png');
    expect(localMediaUrl(THUMB, PAGE)).toBe(THUMB_LOCAL);
  });

  it('leaves this app, this computer, and data that is already here alone', () => {
    for (const url of ['/od/api/plugins/p/asset/poster.png', 'preview.png', 'http://127.0.0.1:5173/logo.svg', 'http://127.0.0.1:8790/a.png', 'http://localhost:9000/a.png', 'data:image/png;base64,AA', 'blob:http://127.0.0.1:5173/1', '', 'http://[']) expect(localMediaUrl(url, PAGE), url).toBe(url);
    expect(localMediaUrl('https://yard.tail1234.ts.net:8447/od-media/x.png', TAIL)).toBe('https://yard.tail1234.ts.net:8447/od-media/x.png');
  });
});

// The engine sends its catalogue previews with a policy that keeps them local; a screen that fetches one and
// puts it in a frame as text loses that header, so the same rule travels in the text.
const META = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' \'unsafe-inline\' \'unsafe-eval\' data: blob:">';
const HTML = '<!doctype html><html><head lang="en"><link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"></head><body><header>Meranti</header></body></html>';

describe('thisComputerOnly', () => {
  it('puts the rule first in the head, before anything the page loads', () => {
    expect(thisComputerOnly(HTML)).toBe(HTML.replace('<head lang="en">', '<head lang="en">' + META));
  });
  it('without a head, puts it after the doctype so the page keeps its mode', () => {
    expect(thisComputerOnly('<!DOCTYPE html><header>x</header>')).toBe('<!DOCTYPE html>' + META + '<header>x</header>');
    expect(thisComputerOnly('<p>x</p>')).toBe(META + '<p>x</p>');
  });
});

describe('catalogue previews fetched by a screen', () => {
  const answers = async (path: string, init: ResponseInit = {}, type = 'text/html; charset=utf-8') => {
    const was = window.fetch;
    window.fetch = (async () => new Response(HTML, { headers: { 'content-type': type, 'x-kept': '1' }, ...init })) as typeof fetch;
    const undo = installLocalMedia(window);
    try {
      const r = await window.fetch(path);
      return { status: r.status, kept: r.headers.get('x-kept'), body: await r.text() };
    } finally {
      undo();
      window.fetch = was;
    }
  };

  it('stay on this computer', async () => {
    for (const path of ['/od/api/plugins/example-meranti/preview', '/od/api/plugins/p/preview?workspaceId=w', '/od/api/plugins/p/example', '/od/api/plugins/p/example/landing', '/od/api/skills/s/example', '/od/api/design-templates/t/example', '/od/api/design-systems/d/preview', '/od/api/design-systems/d/showcase']) {
      const r = await answers(path);
      expect([path, r.status, r.kept, r.body.includes(META)]).toEqual([path, 200, '1', true]);
    }
  });

  it("leave a person's own files, other answers and failures as they are", async () => {
    for (const path of ['/od/api/projects/p/raw/index.html', '/od/api/projects/p/files/index.html', '/od/api/projects/p/files/index.html/preview', '/od/api/live-artifacts/a/preview', 'https://example.com/od/api/plugins/p/preview']) {
      expect((await answers(path)).body, path).toBe(HTML);
    }
    expect((await answers('/od/api/plugins/p/preview', {}, 'application/json')).body).toBe(HTML);
    expect((await answers('/od/api/plugins/p/preview', { status: 404, headers: { 'content-type': 'text/html' } })).body).toBe(HTML);
  });

  it('gives the screen its own fetch back on undo', () => {
    const was = window.fetch;
    installLocalMedia(window)();
    expect(window.fetch).toBe(was);
  });
});

describe('installLocalMedia', () => {
  let undo = () => {};
  beforeEach(() => {
    undo = installLocalMedia(window);
  });
  afterEach(() => undo());

  it('rewrites what a screen sets as an attribute, as React does', () => {
    for (const [tag, attr] of [['img', 'src'], ['video', 'src'], ['video', 'poster'], ['audio', 'src'], ['source', 'src']] as const) {
      const el = document.createElement(tag);
      el.setAttribute(attr, OUTSIDE);
      expect(el.getAttribute(attr), tag + ' ' + attr).toBe(LOCAL);
    }
  });

  it('rewrites what a script sets as a property', () => {
    const img = new Image();
    img.src = OUTSIDE;
    expect(img.getAttribute('src')).toBe(LOCAL);
    const video = document.createElement('video');
    video.src = OUTSIDE;
    video.poster = OUTSIDE;
    expect([video.getAttribute('src'), video.getAttribute('poster')]).toEqual([LOCAL, LOCAL]);
    const source = document.createElement('source');
    source.src = OUTSIDE;
    expect(source.getAttribute('src')).toBe(LOCAL);
  });

  it('rewrites every candidate of a srcset, keeping commas inside an address', () => {
    const img = document.createElement('img');
    img.setAttribute('srcset', THUMB + ' 1x, ' + OUTSIDE + ' 2x, /own.png 3x');
    expect(img.getAttribute('srcset')).toBe(THUMB_LOCAL + ' 1x, ' + LOCAL + ' 2x, /own.png 3x');
    img.srcset = OUTSIDE;
    expect(img.getAttribute('srcset')).toBe(LOCAL);
  });

  it("leaves a person's own pictures and previews, which this app already serves, as they are", () => {
    for (const own of ['/od/api/projects/a13-meranti/raw/hero.png', '/od/api/projects/a13-meranti/files/hero.png', 'http://127.0.0.1:5173/od/api/projects/a13-meranti/raw/clip.mp4', 'hero.png', 'data:image/png;base64,AA']) {
      const img = document.createElement('img');
      img.setAttribute('src', own);
      const video = document.createElement('video');
      video.src = own;
      video.poster = own;
      expect([img.getAttribute('src'), video.getAttribute('src'), video.getAttribute('poster')], own).toEqual([own, own, own]);
    }
  });

  it('changes no other element or attribute', () => {
    const a = document.createElement('a');
    a.setAttribute('href', OUTSIDE);
    const frame = document.createElement('iframe');
    frame.setAttribute('src', OUTSIDE);
    const img = document.createElement('img');
    img.setAttribute('alt', OUTSIDE);
    expect([a.getAttribute('href'), frame.getAttribute('src'), img.getAttribute('alt')]).toEqual([OUTSIDE, OUTSIDE, OUTSIDE]);
  });

  it('can be undone', () => {
    undo();
    const img = document.createElement('img');
    img.setAttribute('src', OUTSIDE);
    const other = new Image();
    other.src = OUTSIDE;
    expect([img.getAttribute('src'), other.getAttribute('src')]).toEqual([OUTSIDE, OUTSIDE]);
  });
});
