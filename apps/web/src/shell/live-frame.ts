// How the live Design stage shows a page the agent wrote (cards OD-A3 and OD-A4). The page is
// untrusted: it runs scripts only, with no origin, so it cannot reach the app, the engine or the API.
export const SANDBOX = 'allow-scripts';
/** A frame is the page at 1280 x 900, drawn at a quarter size on the board. */
export const PAGE = { w: 1280, h: 900 };
export const ZOOM = 0.25;
export const CELL = { w: PAGE.w * ZOOM, h: PAGE.h * ZOOM };

/** The tallest page a thumbnail draws whole: eight screens. Taller pages are cut there. */
export const MOST_PAGE_H = PAGE.h * 8;

/** A frame's preview address that asks the server to add the page-size script (finding 8). */
export const sizedSrc = (src: string) => src + (src.includes('?') ? '&' : '?') + 'spkPageSize=1';

/**
 * The height a page says it is (`{ type: 'spk:page-size', height }`), between one screen and
 * MOST_PAGE_H; null for any other message. The caller checks the message came from that frame.
 */
export function pageHeight(data: unknown): number | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, height } = data as { type?: unknown; height?: unknown };
  if (type !== 'spk:page-size' || typeof height !== 'number' || !Number.isFinite(height)) return null;
  return Math.round(Math.min(MOST_PAGE_H, Math.max(PAGE.h, height)));
}
