// OD-A13: nothing leaves the Mac. OpenDesign's catalogue (plugins, prompt templates, the style picker) names
// preview pictures and clips on other computers. On Spekin's OpenDesign page every picture, clip and sound
// address of another computer becomes this app's own /od-media/<host>/<path>, which local-media-serve.ts
// answers from the vendored engine's files or with a placeholder. The catalogue's data is not changed.
// The same goes for a catalogue preview page shown in a frame (fonts, styles, scripts of other computers are
// refused). A person's own project previews are not touched. Browser-only, no Node imports.
import { isLoopbackName } from './mac-only';

export const LOCAL_MEDIA = '/od-media/';

export function localMediaUrl(url: string, page: string): string {
  let to: URL;
  try {
    to = new URL(url, page);
  } catch {
    return url;
  }
  if (!/^https?:$/.test(to.protocol) || to.origin === new URL(page).origin || isLoopbackName(to.hostname)) return url;
  return LOCAL_MEDIA + to.host + to.pathname;
}

const TAGS = new Set(['IMG', 'VIDEO', 'AUDIO', 'SOURCE']);
const ATTRIBUTES = new Set(['src', 'poster', 'srcset']);

/** The engine's catalogue previews (plugins, skills, templates, design systems). Never a person's own files. */
const CATALOGUE = /^\/od\/api\/(plugins\/[^/]+\/(preview|example(\/[^/]+)?)|(skills|design-templates)\/[^/]+\/example|design-systems\/[^/]+\/(preview|showcase))$/;
const RULE = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' \'unsafe-inline\' \'unsafe-eval\' data: blob:">';

/** A page that loads nothing from another computer: the rule goes before anything the page asks for. */
export function thisComputerOnly(html: string): string {
  const after = /<head(\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  const at = after ? after.index + after[0].length : 0;
  return html.slice(0, at) + RULE + html.slice(at);
}

// The engine serves these previews with such a rule as a header. A screen that fetches one and puts it in a
// frame as text loses the header, so the rule travels in the text.
function localPreviews(win: Window & typeof globalThis): () => void {
  const plain = win.fetch;
  const fetching: typeof fetch = async (input, init) => {
    const answer = await plain.call(win, input, init);
    const url = new URL(typeof input === 'object' && 'url' in input ? input.url : String(input), win.location.href);
    if (url.origin !== win.location.origin || !CATALOGUE.test(url.pathname) || !answer.ok || !answer.headers.get('content-type')?.includes('text/html')) return answer;
    return new Response(thisComputerOnly(await answer.text()), { status: answer.status, statusText: answer.statusText, headers: answer.headers });
  };
  win.fetch = fetching;
  return () => {
    win.fetch = plain;
  };
}

/** Returns the undo, for tests. Call it before the screens draw: it acts when an address is set. */
export function installLocalMedia(win: Window & typeof globalThis): () => void {
  const local = (name: string, value: string) =>
    // A srcset address may hold commas, so it ends at white space (or a comma before it).
    name === 'srcset'
      ? value.replace(/(?:https?:)?\/\/\S+?(?=,?(?:\s|$))/g, (url) => localMediaUrl(url, win.location.href))
      : localMediaUrl(value, win.location.href);
  const undo: (() => void)[] = [localPreviews(win)];

  const element = win.Element.prototype;
  const plain = element.setAttribute;
  element.setAttribute = function (this: Element, name: string, value: string) {
    const attribute = name.toLowerCase();
    plain.call(this, name, TAGS.has(this.tagName) && ATTRIBUTES.has(attribute) ? local(attribute, String(value)) : value);
  };
  undo.push(() => {
    element.setAttribute = plain;
  });

  const properties: [object, string[]][] = [
    [win.HTMLImageElement.prototype, ['src', 'srcset']],
    [win.HTMLMediaElement.prototype, ['src']],
    [win.HTMLVideoElement.prototype, ['poster']],
    [win.HTMLSourceElement.prototype, ['src', 'srcset']],
  ];
  for (const [proto, names] of properties) {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(proto, name);
      const set = own?.set;
      if (!own || !set) continue;
      Object.defineProperty(proto, name, {
        ...own,
        set(this: unknown, value: string) {
          set.call(this, local(name, String(value)));
        },
      });
      undo.push(() => Object.defineProperty(proto, name, own));
    }
  }
  return () => undo.splice(0).forEach((u) => u());
}
