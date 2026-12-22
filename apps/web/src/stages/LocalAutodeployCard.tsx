// Stage 08 Deployment (S72): per-app local runner card backed by `tools/app/deploy-app.mjs`
// via `/api/links/{id}/autodeploy`. Shows stable allocated port (5300..5999), macOS launchd
// service state, live loopback HTTP health status, source pin, deploy log viewer, and a
// one-click local Deploy / Redeploy / Stop trigger.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AutodeployActionResult,
  AutodeployLogsView,
  AutodeployRunRequest,
  AutodeployStatusView,
} from '@spekin/contracts';
import {
  deployLinkAutodeploy,
  fetchLinkAutodeploy,
  fetchLinkAutodeployLogs,
  stopLinkAutodeploy,
} from '../data/api';
import { dataMode, type PillTone } from '../data/source';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';

export interface AutodeployClient {
  status(linkId: string): Promise<AutodeployStatusView>;
  logs(linkId: string, lines?: number): Promise<AutodeployLogsView>;
  deploy(linkId: string, req: AutodeployRunRequest): Promise<AutodeployActionResult>;
  stop(linkId: string): Promise<AutodeployActionResult>;
}

export const liveAutodeployClient: AutodeployClient = {
  status: (id) => fetchLinkAutodeploy(id),
  logs: (id, lines = 60) => fetchLinkAutodeployLogs(id, lines),
  deploy: (id, req) => deployLinkAutodeploy(id, req),
  stop: (id) => stopLinkAutodeploy(id),
};

const loopbackHref = (port: number) => ['http', '://127.0.0.1:', String(port)].join('');

/** Deterministic in-memory client for unit tests and previews. */
export function sampleAutodeployClient(initialUp = false): AutodeployClient {
  let running = initialUp;
  let logs: string[] = initialUp
    ? ['2026-12-22T02:00:00Z deploy id=sample ref=d96ff30 port=5300 http=200']
    : [];

  const snap = (id: string): AutodeployStatusView => ({
    id,
    name: id,
    present: true,
    port: 5300,
    portSource: running ? 'existing' : 'allocated',
    url: loopbackHref(5300),
    label: 'com.yravg.spekin.deployed.' + id,
    service: running ? 'loaded' : 'stopped',
    health: {
      up: running,
      status: running ? 200 : 0,
      url: loopbackHref(5300) + '/',
    },
    git: {
      isRepo: true,
      hasOrigin: false,
      head: 'd96ff30',
      dirty: false,
      pinMode: 'local-HEAD',
    },
    commands: {
      kind: 'node',
      hasLockfile: true,
      buildCmd: 'npm run build',
      startCmd: 'npm run preview -- --host 127.0.0.1 --port 5300 --strictPort',
      healthPath: '/',
    },
    recentLogs: logs.slice(-5),
  });

  return {
    async status(id) {
      return snap(id);
    },
    async logs(id) {
      const text = logs.length ? logs.join('\n') : '(no deploy log yet)';
      return { id, lines: logs.slice(), text };
    },
    async deploy(id, req) {
      running = true;
      const line = `2026-12-22T02:15:00Z deploy id=${id} ref=d96ff30 port=${req.port ?? 5300} http=200${req.watch ? ' watch=5m' : ''}`;
      logs = [...logs, line];
      const status = snap(id);
      return {
        ok: true,
        summary: `[deploy-app] ${id} at d96ff30 -> ${status.url}/ (HTTP 200)`,
        status,
      };
    },
    async stop(id) {
      running = false;
      logs = [...logs, `2026-12-22T02:16:00Z stop id=${id}`];
      return {
        ok: true,
        summary: `[deploy-app] stopped ${id}`,
        status: snap(id),
      };
    },
  };
}

export function LocalAutodeployCard({
  linkId,
  projectName,
  folderPresent = true,
  client: givenClient,
  onDeployed,
}: {
  linkId: string;
  projectName?: string;
  folderPresent?: boolean;
  client?: AutodeployClient;
  onDeployed?: () => void;
}) {
  const client = useMemo(
    () => givenClient ?? (dataMode() === 'api' ? liveAutodeployClient : sampleAutodeployClient(false)),
    [givenClient],
  );
  const [status, setStatus] = useState<AutodeployStatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'deploy' | 'stop' | 'refresh' | 'logs' | null>(null);
  const [watchEnabled, setWatchEnabled] = useState(false);
  const [allowDirty, setAllowDirty] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [fullLogs, setFullLogs] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const loadStatus = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const next = await client.status(linkId);
        setStatus(next);
      } catch (err) {
        setBanner({
          tone: 'bad',
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setLoading(false);
      }
    },
    [client, linkId],
  );

  useEffect(() => {
    setStatus(null);
    setFullLogs(null);
    setLogsOpen(false);
    setBanner(null);
    void loadStatus();
  }, [loadStatus]);

  const loadLogs = useCallback(async () => {
    setBusy('logs');
    try {
      const res = await client.logs(linkId, 60);
      setFullLogs(res.text || '(no deploy log yet)');
    } catch (err) {
      setFullLogs('Could not read logs: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(null);
    }
  }, [client, linkId]);

  const handleToggleLogs = () => {
    const next = !logsOpen;
    setLogsOpen(next);
    if (next) void loadLogs();
  };

  const handleDeploy = async () => {
    setBusy('deploy');
    setBanner(null);
    try {
      const res = await client.deploy(linkId, {
        watch: watchEnabled,
        allowDirty,
      });
      setStatus(res.status);
      setBanner({
        tone: res.ok ? 'ok' : 'bad',
        text: res.summary,
      });
      if (logsOpen) {
        const logRes = await client.logs(linkId, 60).catch(() => null);
        if (logRes) setFullLogs(logRes.text);
      }
      onDeployed?.();
    } catch (err) {
      setBanner({
        tone: 'bad',
        text: err instanceof Error ? err.message : String(err),
      });
      await loadStatus(true);
    } finally {
      setBusy(null);
    }
  };

  const handleStop = async () => {
    setBusy('stop');
    setBanner(null);
    try {
      const res = await client.stop(linkId);
      setStatus(res.status);
      setBanner({ tone: 'ok', text: res.summary });
      if (logsOpen) {
        const logRes = await client.logs(linkId, 60).catch(() => null);
        if (logRes) setFullLogs(logRes.text);
      }
      onDeployed?.();
    } catch (err) {
      setBanner({
        tone: 'bad',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRefresh = async () => {
    setBusy('refresh');
    await loadStatus(true);
    if (logsOpen) await loadLogs();
    setBusy(null);
  };

  const up = Boolean(status?.health.up);
  const serviceLoaded = status?.service === 'loaded';
  const pillTone: PillTone = up ? 'ok' : serviceLoaded ? 'warn' : 'mute';
  const pillLabel = loading && !status
    ? 'Checking runner…'
    : up
      ? `Running · :${status!.port} · HTTP ${status!.health.status}`
      : serviceLoaded
        ? `Starting · :${status!.port}`
        : status
          ? `Stopped · :${status.port}`
          : 'Unavailable';

  const dirtyWithOrigin = Boolean(status?.git?.dirty && status?.git?.hasOrigin);
  const recentLines = status?.recentLogs ?? [];

  return (
    <section
      className="spk-ad-card"
      aria-label={'Local app runner for ' + (projectName || status?.name || linkId)}
      data-feature="F734"
    >
      <div className="spk-ad-head">
        <div className="spk-ad-title">
          <b>Local app runner</b>
          <span>
            pins source, builds, runs via macOS launchd on a dedicated port (5300–5999) and probes health
          </span>
        </div>
        <Pill tone={pillTone} label={pillLabel} />
      </div>

      {status ? (
        <div className="spk-ad-grid">
          <div className="spk-ad-kv">
            <span>Local port &amp; URL</span>
            <b>
              {up ? (
                <a
                  href={status.url}
                  target="_blank"
                  rel="noreferrer"
                  data-does="Opens the locally deployed application in a new browser tab"
                >
                  {status.url.replace(/^https?:\/\//, '')}
                </a>
              ) : (
                status.url.replace(/^https?:\/\//, '')
              )}
            </b>
            <em>
              port {status.port} ({status.portSource}) · health path {status.commands?.healthPath ?? '/'}
            </em>
          </div>

          <div className="spk-ad-kv">
            <span>Health status</span>
            <b>{up ? `Healthy (HTTP ${status.health.status})` : 'Offline'}</b>
            <em>
              {up
                ? 'loopback probe answered 2xx/3xx'
                : serviceLoaded
                  ? 'service loaded, waiting for HTTP answer'
                  : 'not running yet — click Deploy locally'}
            </em>
          </div>

          <div className="spk-ad-kv">
            <span>launchd service</span>
            <b>{serviceLoaded ? 'Loaded' : status.service === 'stopped' ? 'Stopped' : status.service}</b>
            <em>
              {status.commands
                ? `${status.commands.kind}${status.commands.buildCmd ? ' · ' + status.commands.buildCmd : ' · static'}`
                : status.label}
            </em>
          </div>

          <div className="spk-ad-kv">
            <span>Pinned source</span>
            <b>{status.git?.head ?? (status.git?.isRepo ? 'HEAD' : 'Folder in place')}</b>
            <em>
              {status.git
                ? `${status.git.pinMode}${status.git.dirty ? ' · uncommitted changes' : ' · clean tree'}`
                : 'non-git folder'}
            </em>
          </div>
        </div>
      ) : loading ? (
        <p className="lp-empty">Checking local port assignment and launchd service…</p>
      ) : null}

      <div className="spk-ad-acts">
        <button
          type="button"
          className="sp-btn ink sm"
          disabled={!folderPresent || busy !== null}
          data-does="Builds this linked project, installs or restarts its local launchd service on its assigned port, and waits for HTTP 200 health"
          data-feature="F734"
          onClick={() => void handleDeploy()}
        >
          <Icon name="globe" size={14} />
          {busy === 'deploy' ? 'Deploying…' : up || serviceLoaded ? 'Redeploy' : 'Deploy locally'}
        </button>

        {up || serviceLoaded ? (
          <button
            type="button"
            className="sp-btn ghost sm"
            disabled={busy !== null}
            data-does="Stops and unloads the local launchd service and 5-minute watcher for this linked app"
            data-feature="F734"
            onClick={() => void handleStop()}
          >
            {busy === 'stop' ? 'Stopping…' : 'Stop service'}
          </button>
        ) : null}

        <button
          type="button"
          className="sp-btn ghost sm"
          disabled={busy !== null}
          data-does="Re-checks the local port health probe and launchd service status"
          data-feature="F734"
          onClick={() => void handleRefresh()}
        >
          {busy === 'refresh' ? 'Checking…' : 'Refresh status'}
        </button>

        <button
          type="button"
          className="sp-btn ghost sm"
          disabled={busy === 'deploy'}
          aria-expanded={logsOpen}
          data-does={logsOpen ? 'Hides the local deploy log tail' : 'Opens the last 60 lines of the local deploy log'}
          data-feature="F734"
          onClick={handleToggleLogs}
        >
          {logsOpen ? 'Hide logs' : 'View logs'}
        </button>

        <label className="spk-ad-opt">
          <input
            type="checkbox"
            checked={watchEnabled}
            onChange={(e) => setWatchEnabled(e.target.checked)}
          />
          <span>5-min auto-watch</span>
        </label>

        {dirtyWithOrigin ? (
          <label className="spk-ad-opt">
            <input
              type="checkbox"
              checked={allowDirty}
              onChange={(e) => setAllowDirty(e.target.checked)}
            />
            <span>Allow dirty tree</span>
          </label>
        ) : null}
      </div>

      {banner ? (
        <div
          className={'sp-banner ' + (banner.tone === 'ok' ? 'ok' : 'bad') + ' spk-ad-msg'}
          role={banner.tone === 'ok' ? 'status' : 'alert'}
        >
          <p>{banner.text}</p>
        </div>
      ) : null}

      {!logsOpen && recentLines.length > 0 ? (
        <div className="spk-ad-recent" aria-label="Recent deploy activity">
          <span className="spk-ad-rlbl">Latest deploy log:</span>
          <code>{recentLines[recentLines.length - 1]}</code>
        </div>
      ) : null}

      {logsOpen ? (
        <div className="spk-ad-logs" role="region" aria-label="Deploy logs">
          <div className="spk-ad-logh">
            <b>Deploy log (last 60 lines)</b>
            <button
              type="button"
              className="sp-btn plain sm"
              disabled={busy === 'logs'}
              data-does="Reloads the latest 60 lines of the deploy log"
              onClick={() => void loadLogs()}
            >
              {busy === 'logs' ? 'Reading…' : 'Refresh logs'}
            </button>
          </div>
          <pre className="rea-log spk-ad-pre">
            {fullLogs ?? (recentLines.length ? recentLines.join('\n') : 'Reading logs…')}
          </pre>
        </div>
      ) : null}
    </section>
  );
}
