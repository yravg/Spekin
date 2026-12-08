// OD-C11: pure unit tests for rebranding daemon/engine "OpenDesign" text at the /od proxy.
import { describe, expect, it } from 'vitest';
import { createSseRebrander, isJsonContentType, isSseContentType, rebrandJsonBody, rebrandScope, rebrandSseEvent } from '../od-app/rebrand-response';

describe('rebrandScope', () => {
  it('classifies /od/api/agents, /od/api/runs and other /od/api/* paths', () => {
    expect(rebrandScope('/od/api/agents')).toBe('agents');
    expect(rebrandScope('/od/api/agents?stream=1')).toBe('agents');
    expect(rebrandScope('/od/api/agents/claude/companion/install')).toBe('agents');
    expect(rebrandScope('/od/api/runs')).toBe('runs');
    expect(rebrandScope('/od/api/runs/r-1/events?after=0')).toBe('runs');
    expect(rebrandScope('/od/api/projects/p-1/share-state')).toBe('api-error-only');
    expect(rebrandScope('/od/api/plugins')).toBe('api-error-only');
    expect(rebrandScope('/od/api/integrations/vela/login')).toBe('api-error-only');
  });

  it('ignores non-/od/api/* paths', () => {
    for (const u of ['/api/agents', '/api/projects', '/od/artifacts/index.html', '/od/frames/a.png', '/settings', '/create', '/']) {
      expect(rebrandScope(u), u).toBeNull();
    }
  });
});

describe('content type helpers', () => {
  it('detects JSON and SSE content types with optional charset', () => {
    expect(isJsonContentType('application/json')).toBe(true);
    expect(isJsonContentType('application/json; charset=utf-8')).toBe(true);
    expect(isJsonContentType('application/problem+json')).toBe(true);
    expect(isJsonContentType('text/html')).toBe(false);
    expect(isSseContentType('text/event-stream')).toBe(true);
    expect(isSseContentType('text/event-stream; charset=utf-8')).toBe(true);
    expect(isSseContentType('application/json')).toBe(false);
  });
});

describe('rebrandJsonBody', () => {
  it('rebrands agent authMessage and diagnostics while preserving ids, URLs and profile names', () => {
    const payload = {
      agents: [
        {
          id: 'claude',
          name: 'Claude Code',
          available: true,
          path: '/Users/dev/OpenDesign/bin/claude',
          authStatus: 'missing',
          authMessage: 'Claude Code is installed but is not authenticated. If OpenDesign was launched outside an interactive shell, your shell rc files may not be loaded.',
          diagnostics: [
            {
              reason: 'auth-missing',
              severity: 'error',
              message: 'Claude Code is installed but is not authenticated. If OpenDesign was launched outside an interactive shell, your shell rc files may not be loaded.',
              detail: 'Install the pinned OpenDesign profile bundle in Harness profile `open-design`, then rescan.',
            },
          ],
          installUrl: 'https://github.com/nexu-io/open-design',
        },
        {
          id: 'deepseek-harness',
          name: 'DeepSeek Harness',
          diagnostics: [
            {
              reason: 'untested-version',
              severity: 'warning',
              message: 'DeepSeek Harness 9.9.9 has not been tested with this OpenDesign build.',
            },
          ],
        },
      ],
    };

    const out = JSON.parse(rebrandJsonBody(JSON.stringify(payload), 'agents', 200));
    expect(out.agents[0].authMessage).toContain('If Spekin was launched');
    expect(out.agents[0].authMessage).not.toContain('OpenDesign');
    expect(out.agents[0].diagnostics[0].message).toContain('If Spekin was launched');
    expect(out.agents[0].diagnostics[0].detail).toBe('Install the pinned Spekin profile bundle in Harness profile `open-design`, then rescan.');
    expect(out.agents[1].diagnostics[0].message).toBe('DeepSeek Harness 9.9.9 has not been tested with this Spekin build.');
    expect(out.agents[0].path).toBe('/Users/dev/OpenDesign/bin/claude');
    expect(out.agents[0].installUrl).toBe('https://github.com/nexu-io/open-design');
  });

  it('rebrands agent action error envelopes', () => {
    const body = JSON.stringify({ error: { code: 'BAD_REQUEST', message: 'This agent has no OpenDesign connection component.' } });
    const out = JSON.parse(rebrandJsonBody(body, 'agents', 400));
    expect(out.error.message).toBe('This agent has no Spekin connection component.');
    expect(out.error.code).toBe('BAD_REQUEST');
  });

  it('rebrands run failure details while leaving identifiers intact', () => {
    const body = JSON.stringify({
      id: 'run-1',
      status: 'failed',
      errorMessage: 'Claude Code could not authenticate. Retry the OpenDesign request.',
      error: {
        code: 'AGENT_EXECUTION_FAILED',
        message: 'OpenDesign could not verify Claude Code.',
        details: {
          detail: 'Set CLAUDE_CONFIG_DIR in Settings so OpenDesign spawns the same profile that works in your terminal.',
        },
      },
    });
    const out = JSON.parse(rebrandJsonBody(body, 'runs', 200));
    expect(out.errorMessage).toBe('Claude Code could not authenticate. Retry the Spekin request.');
    expect(out.error.message).toBe('Spekin could not verify Claude Code.');
    expect(out.error.details.detail).toContain('so Spekin spawns the same profile');
  });

  it('rebrands HTTP >= 400 errors on other /od/api/* routes (both OpenDesign and Open Design)', () => {
    const share409 = JSON.stringify({
      error: 'WORKSPACE_IDENTITY_REQUIRED',
      message: 'Publishing a public link needs a signed-in workspace. Sign in to OpenDesign Cloud, or use Deploy to publish this file without one.',
    });
    expect(JSON.parse(rebrandJsonBody(share409, 'api-error-only', 409))).toEqual({
      error: 'WORKSPACE_IDENTITY_REQUIRED',
      message: 'Publishing a public link needs a signed-in workspace. Sign in to Spekin Cloud, or use Deploy to publish this file without one.',
    });

    const vela500 = JSON.stringify({ error: 'Update the Vela CLI to sign in with this Open Design version.' });
    expect(JSON.parse(rebrandJsonBody(vela500, 'api-error-only', 500))).toEqual({
      error: 'Update the Vela CLI to sign in with this Spekin version.',
    });
  });

  it('never alters 2xx responses on plugins, community, project files or conversations', () => {
    const plugin200 = JSON.stringify({ plugins: [{ id: 'od-1', message: 'Built by OpenDesign', description: 'OpenDesign official plugin' }] });
    expect(rebrandJsonBody(plugin200, 'api-error-only', 200)).toBe(plugin200);
  });

  it('leaves invalid JSON untouched', () => {
    const broken = '{"message": "OpenDesign"';
    expect(rebrandJsonBody(broken, 'agents', 200)).toBe(broken);
  });
});

describe('SSE rebranding', () => {
  it('rebrands agent SSE frames and streams chunk-by-chunk across splits', () => {
    const sse = createSseRebrander('agents');
    const full =
      'event: agent\n' +
      'data: {"id":"deepseek-harness","authMessage":"Open Settings → Models. Return to OpenDesign and retry.","diagnostics":[{"message":"OpenDesign could not verify version."}]}\n\n' +
      'event: done\n' +
      'data: {}\n\n';

    const parts = [full.slice(0, 35), full.slice(35, 110), full.slice(110)];
    const out = parts.map((p) => sse.push(p)).join('') + sse.flush();
    expect(out).toContain('Open Settings → Models. Return to Spekin and retry.');
    expect(out).toContain('Spekin could not verify version.');
    expect(out).not.toContain('OpenDesign');
    expect(out).toContain('event: done\ndata: {}\n\n');
  });

  it('rebrands only error events on runs SSE, never assistant text deltas', () => {
    const textDelta = 'id: 1\nevent: text_delta\ndata: {"text":"OpenDesign is a design tool."}\n\n';
    const errEvent =
      'id: 2\nevent: error\ndata: {"message":"Retry OpenDesign.","error":{"code":"AUTH","message":"OpenDesign auth failed.","details":{"detail":"Run agy once — persists across OpenDesign runs."}}}\n\n';

    expect(rebrandSseEvent(textDelta.trimEnd(), 'runs')).toBe(textDelta.trimEnd());
    const rewritten = rebrandSseEvent(errEvent.trimEnd(), 'runs');
    expect(rewritten).toContain('id: 2\nevent: error\n');
    expect(rewritten).toContain('Retry Spekin.');
    expect(rewritten).toContain('Spekin auth failed.');
    expect(rewritten).toContain('persists across Spekin runs.');
    expect(rewritten).not.toContain('OpenDesign');
  });
});
