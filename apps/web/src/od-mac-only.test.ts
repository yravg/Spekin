// @vitest-environment jsdom
// OD-A11: over the tailnet, a link to an address of the computer that runs Spekin (Spekin cloud's
// sign-in page, 127.0.0.1) cannot open on the other device, so the screen says so.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installMacOnly, isLoopbackName } from '../od-app/mac-only';

const SIGN_IN = 'http://127.0.0.1:8791/device?code=AB';
const notice = () => document.querySelector('[data-spk-mac-only]');
const link = (href: string) => {
  const a = document.createElement('a');
  a.href = href;
  const words = document.createElement('span');
  words.textContent = 'Open';
  a.append(words);
  document.body.append(a);
  return a;
};
const click = (a: HTMLElement) => a.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
let remove: (() => void) | undefined;
afterEach(() => {
  remove?.();
  document.body.replaceChildren();
});

describe('names of the computer itself', () => {
  it('are loopback addresses and .localhost names', () => {
    for (const h of ['127.0.0.1', 'localhost', '[::1]', '127.9.9.9', 'od-abc.localhost']) expect(isLoopbackName(h), h).toBe(true);
    for (const h of ['yard.tail1.ts.net', 'example.com', 'localhost.example.com', '10.0.0.1']) expect(isLoopbackName(h), h).toBe(false);
  });
});

describe('on another device', () => {
  const install = () => {
    const opened = vi.fn(() => null);
    window.open = opened;
    remove = installMacOnly(window, 'yard.tail1.ts.net');
    return opened;
  };

  it('says a link to the computer works on the Mac only, instead of opening it', () => {
    install();
    expect(click(link(SIGN_IN))).toBe(false);
    expect(notice()?.textContent).toContain('works on the Mac only');
    expect(notice()?.textContent).toContain(SIGN_IN);
    expect(notice()?.getAttribute('role')).toBe('alert');
    (notice()!.querySelector('button') as HTMLButtonElement).click();
    expect(notice()).toBeNull();
  });

  it('says the same when the screen opens one by itself, once', () => {
    const opened = install();
    expect(window.open(SIGN_IN, '_blank')).toBeNull();
    window.open('http://od-abc.localhost:8790/x');
    expect(opened).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-spk-mac-only]')).toHaveLength(1);
  });

  it('says it as soon as a Spekin cloud sign-in starts: its page opens on the computer itself', async () => {
    const sent = vi.fn(async () => new Response('{}'));
    window.fetch = sent;
    install();
    await window.fetch('/od/api/integrations/vela/status');
    await window.fetch('/od/api/integrations/vela/login/cancel', { method: 'POST' });
    expect(notice()).toBeNull();
    await window.fetch('/od/api/integrations/vela/login', { method: 'POST' });
    expect(notice()?.textContent).toContain('works on the Mac only');
    expect(sent).toHaveBeenCalledTimes(3);
    remove!();
    expect(window.fetch).toBe(sent);
  });

  it('says it for the other steps that end on the computer itself', async () => {
    window.fetch = vi.fn(async () => new Response('{}'));
    install();
    for (const [url, method, words] of [
      ['/od/api/mcp/install-info', 'GET', 'MCP'],
      ['/od/api/preview/isolation', 'GET', 'powered'],
      ['/od/api/mcp/oauth/start', 'POST', 'account'],
      ['/od/api/xai/oauth/start', 'POST', 'account'],
      ['/od/api/connectors/github/connect', 'POST', 'account'],
    ]) {
      await window.fetch(new Request('https://yard.tail1.ts.net' + url, { method }));
      expect(notice()?.textContent, url).toContain('works on the Mac only');
      expect(notice()?.textContent, url).toContain(words);
      notice()!.querySelector('button')!.click();
    }
    for (const [url, method] of [['/od/api/connectors', 'GET'], ['/od/api/connectors/github', 'GET'], ['/od/api/mcp/servers', 'GET'], ['/od/api/projects', 'POST']]) await window.fetch(url!, { method });
    expect(notice()).toBeNull();
  });

  it('leaves every other link and window alone', () => {
    const opened = install();
    for (const href of ['https://example.com/', '/settings', 'blob:https://yard.tail1.ts.net/1', 'mailto:a@example.com']) {
      expect(click(link(href)), href).toBe(true);
      window.open(href);
    }
    window.open();
    expect(opened).toHaveBeenCalledTimes(5);
    expect(notice()).toBeNull();
  });
});

describe('on the computer itself', () => {
  it('changes nothing', () => {
    const open = window.open;
    const fetching = window.fetch;
    remove = installMacOnly(window, '127.0.0.1');
    expect(window.open).toBe(open);
    expect(window.fetch).toBe(fetching);
    const a = link(SIGN_IN);
    a.addEventListener('click', (e) => e.preventDefault());
    click(a);
    expect(notice()).toBeNull();
  });
});
