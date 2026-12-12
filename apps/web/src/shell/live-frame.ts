// How the live Design stage shows a page the agent wrote (cards OD-A3 and OD-A4). The page is
// untrusted: it runs scripts only, with no origin, so it cannot reach the app, the engine or the API.
export const SANDBOX = 'allow-scripts';
/** A frame is the page at 1280 x 900, drawn at a quarter size on the board. */
export const PAGE = { w: 1280, h: 900 };
export const ZOOM = 0.25;
export const CELL = { w: PAGE.w * ZOOM, h: PAGE.h * ZOOM };
