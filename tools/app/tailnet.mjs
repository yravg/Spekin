// Live mode over the tailnet (card OD-A11, D-TAIL-1): this install's secret, and the link that
// carries it. The web server checks it (apps/web/od-app/tailnet-gate.ts). Tailscale is only ever
// asked for its status; nothing here changes its configuration.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const tailnetTokenFile = (dataDir) => join(dataDir, 'tailnet-token');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The token in `$SPEKIN_DATA/tailnet-token` (mode 0600): made when there is none, or anew with `renew`. */
export function tailnetToken(dataDir, { renew = false } = {}) {
  const file = tailnetTokenFile(dataDir);
  mkdirSync(dataDir, { recursive: true });
  if (!renew) {
    let saved = '';
    try {
      saved = readFileSync(file, 'utf8').trim();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (TOKEN.test(saved)) {
      chmodSync(file, 0o600);
      return { file, token: saved, made: false };
    }
  }
  const token = randomBytes(32).toString('base64url');
  // Written whole beside it, then moved into place: the web server never reads half a token.
  const next = file + '.' + randomBytes(6).toString('hex');
  writeFileSync(next, token + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(next, 0o600);
  renameSync(next, file);
  return { file, token, made: true };
}

/** From `tailscale serve status --json`: the https names whose root is this web port, and raw TCP forwards to it. */
export function readServe(status, webPort) {
  const toApp = (target) => typeof target === 'string' && new RegExp('^(http://)?(127\\.0\\.0\\.1|localhost|\\[::1\\]):' + webPort + '/?$').test(target);
  const served = [];
  const raw = [];
  for (const config of [status, ...Object.values(status?.Foreground ?? {})]) {
    for (const [name, web] of Object.entries(config?.Web ?? {})) {
      const port = name.split(':').pop();
      if (config.TCP?.[port]?.HTTP || !toApp(web?.Handlers?.['/']?.Proxy)) continue;
      served.push({ url: 'https://' + name.replace(/:443$/, ''), funnel: config.AllowFunnel?.[name] === true || status.AllowFunnel?.[name] === true });
    }
    for (const [port, tcp] of Object.entries(config?.TCP ?? {})) if (toApp(tcp?.TCPForward)) raw.push(port);
  }
  return { served, raw };
}

/** What `npm run app` says about the tailnet. Only a served name puts the token on screen. */
export function tailnetLines(status, webPort, token) {
  const { served, raw } = readServe(status, webPort);
  const lines = served.flatMap(({ url, funnel }) => [
    '  Tailnet ' + url + '/?spk=' + token,
    ...(funnel ? ['  WARNING: Tailscale Funnel puts ' + url + ' on the public internet, with only this token in front of it. Turn Funnel off unless you mean that.'] : []),
  ]);
  if (served.length) lines.push('          Open it once on each device (the cookie lasts 30 days). Keep it secret; npm run app -- --new-tailnet-token locks old links out.');
  else lines.push('  Tailnet off. To use Spekin from your other devices: tailscale serve --bg --https=8447 http://127.0.0.1:' + webPort + '  then start npm run app again for the link.');
  for (const port of raw) lines.push('  WARNING: a raw TCP forward (port ' + port + ') to the app lets a device pose as this computer and skip the token. Remove it: tailscale serve --tcp=' + port + ' off');
  return lines;
}

/** `tailscale serve status --json`, or null. SPEKIN_TAILSCALE names another tailscale command. */
export function tailscaleStatus(env) {
  const commands = env.SPEKIN_TAILSCALE ? [env.SPEKIN_TAILSCALE] : ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
  for (const command of commands) {
    try {
      return JSON.parse(execFileSync(command, ['serve', 'status', '--json'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], env }));
    } catch (error) {
      if (error.code !== 'ENOENT') return null;
    }
  }
  return null;
}
