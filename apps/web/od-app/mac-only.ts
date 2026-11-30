// OD-A11: OpenDesign's screens use some addresses of the computer that runs Spekin, such as the
// Spekin cloud sign-in page on 127.0.0.1. On another device (over the tailnet) such an address leads
// nowhere, so a click or a window for one, and a step that ends on that computer (cloud or account
// sign-in, MCP setup, the powered preview), says that it works on the Mac only. On the computer
// itself nothing is changed.

export const isLoopbackName = (host: string) => /^(127(\.\d+){3}|\[::1\]|([a-z0-9-]+\.)*localhost)$/i.test(host);

const ACCOUNT = 'Connecting this account sends the sign-in back to the computer that runs Spekin: connect it there.';
/** OpenDesign's calls that begin something only the computer itself can finish. */
const STEPS: [method: string, path: RegExp, words: string][] = [
  ['POST', /\/api\/integrations\/vela\/login$/, 'Spekin cloud signs in on the computer that runs Spekin: finish it in the browser there, then come back.'],
  ['GET', /\/api\/mcp\/install-info$/, 'The MCP setup commands and addresses here are for tools on the computer that runs Spekin.'],
  ['GET', /\/api\/preview\/isolation$/, 'This page asks for the powered preview (its own local address). Here it shows in the plain preview, and parts of it may not work.'],
  ['POST', /\/api\/(mcp|xai)\/oauth\/start$/, ACCOUNT],
  ['POST', /\/api\/connectors\/[^/]+\/connect$/, ACCOUNT],
];

/** Returns the undo, for tests. */
export function installMacOnly(win: Window, pageHost: string = win.location.hostname): () => void {
  if (isLoopbackName(pageHost)) return () => {};
  const doc = win.document;
  const macOnly = (address: string) => {
    try {
      const url = new URL(address, win.location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== win.location.origin && isLoopbackName(url.hostname);
    } catch {
      return false;
    }
  };
  const say = (what: string) => {
    doc.querySelector('[data-spk-mac-only]')?.remove();
    const box = doc.createElement('div');
    box.setAttribute('data-spk-mac-only', '');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;z-index:2147483647;left:8px;right:8px;top:8px;max-width:560px;margin:0 auto;padding:12px 14px;border:1px solid CanvasText;border-radius:10px;background:Canvas;color:CanvasText;font-family:system-ui,sans-serif;line-height:1.45;overflow-wrap:anywhere';
    const text = doc.createElement('p');
    text.style.margin = '0 0 10px';
    text.textContent = 'This works on the Mac only. ' + what;
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.style.cssText = 'min-width:88px;min-height:44px';
    close.addEventListener('click', () => box.remove());
    box.append(text, close);
    doc.body.append(box);
  };

  const sayAddress = (address: string) => say(address + ' is an address of the computer that runs Spekin: finish this step there (a browser may already be open on it).');

  const clicked = (event: Event) => {
    const a = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || !macOnly(a.href)) return;
    event.preventDefault();
    sayAddress(a.href);
  };
  doc.addEventListener('click', clicked, true);
  const open = win.open;
  win.open = (url, ...rest) => {
    if (url && macOnly(String(url))) {
      sayAddress(String(url));
      return null;
    }
    return open.call(win, url, ...rest);
  };
  const fetching = win.fetch;
  const watching: typeof win.fetch = (input, init) => {
    const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET');
    const url = typeof input === 'object' && 'url' in input ? input.url : String(input);
    const step = STEPS.find(([m, path]) => m === method.toUpperCase() && path.test(url.split('?')[0]!));
    if (step) say(step[2]);
    return fetching.call(win, input, init);
  };
  win.fetch = watching;
  return () => {
    doc.removeEventListener('click', clicked, true);
    win.open = open;
    win.fetch = fetching;
  };
}
