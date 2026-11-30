// Nothing leaves this computer (OD-A12). A browser check calls guardLocal on every context it opens: a request
// to any other computer is stopped and listed, so the check can fail on it. Stopping it also means a slow or
// unreachable host cannot hang a run.
const THIS_COMPUTER = new Set(['127.0.0.1', 'localhost', '[::1]']);

// data:, blob: and about: URLs go nowhere.
export const isLocal = (url) => {
  const u = new URL(url);
  return !/^(https?|wss?):$/.test(u.protocol) || THIS_COMPUTER.has(u.hostname);
};

// Returns the list that fills up as the context's pages try to reach other computers. Pass the same list for
// several contexts.
export async function guardLocal(context, outside = []) {
  context.on('page', (page) => page.on('websocket', (ws) => { if (!isLocal(ws.url())) outside.push(ws.url()); }));
  await context.route((url) => !isLocal(url.href), (route) => { outside.push(route.request().url()); return route.abort(); });
  return outside;
}
