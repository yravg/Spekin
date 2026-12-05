#!/usr/bin/env node
// Golden answers of the daemon's failure naming, for the Rust port (card OD-B18, run card 2):
// classifyRunFailure / isResumableFailure / isAcpCliSessionRefusalText (dist/run-failure-classification.js),
// decideSafeRunRetry / decidePostToolResumeRecovery / computeRetryBackoffMs (dist/run-retry-policy.js),
// runResultFromStatus / deriveRunErrorCode (dist/run-result.js), diagnoseClaudeCliFailure
// (dist/claude-diagnostics.js), classifyAgentServiceFailure / reportsToolPrincipalAuthFailure /
// classifyAgentAuthFailure (dist/runtimes/auth.js), withAcpHandshakeFailureGuidance
// (dist/runtimes/acp-handshake-failure.js), failureCardStderrTail (dist/run-diagnostics.js),
// resolveAgentResumeFailurePolicy (dist/agent-session-resume.js), and from dist/server.js, whose module
// starts the server and so is read as text: createSseErrorPayload, rewriteKnownAgentStreamError, the
// run's deriveRpcCloseReason and retryAnalyticsBase closures (evaluated with their free variables as
// stubs), and the failed close's error choice (written out below from server.js:14606-14650, OpenCode's
// session-log read left out).
//
//   node tools/parity/failure-golden.mjs          check: exit 1 when the golden would change
//   node tools/parity/failure-golden.mjs --write  write crates/spekin-server/src/runs/golden/failure.json
//   cargo test -p spekin-server --release failure
//
// Needs the engine built (vendor/open-design/apps/daemon/dist). Every text is made up (Meranti Yard);
// key-like text is obviously fake. Math.random is stubbed per case; a case's "random" is the value.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/failure.json');
if (!existsSync(resolve(dist, 'run-failure-classification.js'))) {
  console.error('failure-golden: build the engine first (vendor/open-design/apps/daemon/dist is missing)');
  process.exit(2);
}
const load = (p) => import(pathToFileURL(resolve(dist, p)).href);
const { classifyRunFailure, isResumableFailure, isAcpCliSessionRefusalText } = await load('run-failure-classification.js');
const { decideSafeRunRetry, decidePostToolResumeRecovery, computeRetryBackoffMs } = await load('run-retry-policy.js');
const { runResultFromStatus, deriveRunErrorCode } = await load('run-result.js');
const { diagnoseClaudeCliFailure } = await load('claude-diagnostics.js');
const { classifyAgentServiceFailure, reportsToolPrincipalAuthFailure, classifyAgentAuthFailure, antigravityQuotaGuidance } = await load('runtimes/auth.js');
const { withAcpHandshakeFailureGuidance } = await load('runtimes/acp-handshake-failure.js');
const { failureCardStderrTail } = await load('run-diagnostics.js');
const { resolveAgentResumeFailurePolicy } = await load('agent-session-resume.js');
const { createCompatApiError } = await load('http/api-errors.js');

// server.js pieces, cut out of the compiled file by their own text.
const server = readFileSync(resolve(dist, 'server.js'), 'utf8');
const cut = (from, to) => {
  const a = server.indexOf(from);
  const b = server.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error('failure-golden: server.js no longer has ' + from);
  return server.slice(a, b);
};
const { createSseErrorPayload, rewriteKnownAgentStreamError } = new Function('createCompatApiError', 'antigravityQuotaGuidance',
  cut('function createSseErrorPayload(', '/**\n * The runtime identity') + '\nreturn { createSseErrorPayload, rewriteKnownAgentStreamError };',
)(createCompatApiError, antigravityQuotaGuidance);
const rpcCloseSource = cut('const deriveRpcCloseReason = ', '\n        // The protocol withholds');
const deriveRpcCloseReason = (i) => new Function('pendingRpcCloseReason', 'run', rpcCloseSource + '\nreturn deriveRpcCloseReason;')(
  i.pending ?? null, { cancelRequested: i.cancelRequested },
)(i.status, i.code ?? null, i.signal ?? null);
const analyticsSource = cut('const retryAnalyticsBase = ', 'const destroyChildStdio');
const retryAnalyticsBase = (i) => new Function('resolveRunProjectKindForAnalytics', 'projectRecord', 'designSystemId', 'projectId',
  'conversationId', 'run', 'agentIdToTracking', 'agentId', 'modelIdForTracking', 'safeModel', 'model',
  analyticsSource + '\nreturn retryAnalyticsBase;',
)(() => i.runProjectKind, { metadata: {} }, i.designSystemId, i.projectId, i.conversationId, i.run,
  () => i.agentProviderId, 'stub', () => i.modelId, null, null)(i.decision, i.failure, i.errorCode);

// The failed close's error (server.js:14606-14650) for a run that is not already terminal.
function failedClose(i) {
  const diagnostic = diagnoseClaudeCliFailure({
    agentId: i.agentId, exitCode: i.exitCode, signal: i.signal, stderrTail: i.stderrTail, stdoutTail: i.stdoutTail,
    env: i.env, resolvedBin: i.resolvedBin,
  });
  const serviceCode = classifyAgentServiceFailure(i.stderrTail + '\n' + i.stdoutTail);
  if (diagnostic) {
    return createSseErrorPayload(diagnostic.code ?? serviceCode ?? 'AGENT_EXECUTION_FAILED', diagnostic.message, { retryable: diagnostic.retryable, details: { detail: diagnostic.detail } });
  }
  if (serviceCode) {
    const detail = (i.stderrTail || i.stdoutTail || '').trim();
    return createSseErrorPayload(serviceCode, detail || 'The model service returned an error.', { retryable: true });
  }
  const rewritten = rewriteKnownAgentStreamError(i.agentId, (i.stderrTail || i.stdoutTail || '').trim(), i.stderrTail + '\n' + i.stdoutTail);
  if (rewritten !== 'Agent stream error') {
    return withAcpHandshakeFailureGuidance(createSseErrorPayload('AGENT_EXECUTION_FAILED', rewritten, { retryable: true }), { agentName: i.agentName });
  }
  return undefined;
}

const realRandom = Math.random;
const fns = {
  classify: (i) => classifyRunFailure(i),
  resumable: (i) => isResumableFailure(i),
  safe_retry: (i, r) => decideSafeRunRetry({ ...i, random: () => r }),
  post_tool: (i) => decidePostToolResumeRecovery(i),
  backoff: (i, r) => computeRetryBackoffMs(i.attempt, i.category, () => r),
  run_result: (i) => runResultFromStatus(i),
  error_code: (i) => deriveRunErrorCode(i),
  rpc_close: (i) => deriveRpcCloseReason(i),
  analytics: (i) => retryAnalyticsBase(i),
  sse: (i) => createSseErrorPayload(i.code, i.message, i.init),
  rewrite: (i) => rewriteKnownAgentStreamError(i.agentId, i.message, i.failureText),
  diagnose: (i) => diagnoseClaudeCliFailure(i),
  service: (i) => classifyAgentServiceFailure(i),
  tool_principal: (i) => reportsToolPrincipalAuthFailure(i),
  agent_auth: (i) => classifyAgentAuthFailure(i.agentId, i.text),
  handshake: (i) => withAcpHandshakeFailureGuidance(i.payload, { agentName: i.agentName }),
  refusal: (i) => isAcpCliSessionRefusalText(i),
  stderr_tail: (i) => failureCardStderrTail(i),
  resume_policy: (i) => resolveAgentResumeFailurePolicy(i),
  failed_close: (i) => failedClose(i),
};

const cases = [];
const add = (fn, name, input, random) => cases.push({ fn, name, input, ...(random === undefined ? {} : { random }) });

// ---- classifyRunFailure -------------------------------------------------------------------------
let seq = 0;
const ev = (event, data) => ({ id: ++seq, event, data, timestamp: 1_700_000_000_000 + seq });
const start = (extra = {}) => ev('start', { agentId: 'claude', streamFormat: 'claude-stream-json', ...extra });
const rc = (reason, extra = {}) => ev('diagnostic', { type: 'runtime_close', rpc_close_reason: reason, status: 'failed', ...extra });
const stderr = (chunk) => ev('stderr', { chunk });
const agent = (data) => ev('agent', data);
const errEv = (message, code = 'AGENT_EXECUTION_FAILED', extra = {}) => ev('error', { message, error: { code, message, ...extra } });
const mac = { platform: 'darwin', release: '24.1.0' };
const failed = (error, errorCode, events, extra = {}) => ({
  result: 'failed',
  status: { status: 'failed', error, errorCode: errorCode ?? null, exitCode: 1, signal: null },
  errorCode,
  agentId: 'claude',
  events,
  hostOs: mac,
  ...extra,
});
const C = (name, input) => add('classify', name, input);

// The four live cases.
{
  const m = 'mock claude: the upstream request failed';
  C('live a: upstream request failed', failed(m, 'AGENT_EXECUTION_FAILED', [
    start(), stderr(m + '\n'),
    ev('error', { message: m, error: { code: 'AGENT_EXECUTION_FAILED', message: m, retryable: true }, stderrTail: m }),
    rc('exit_nonzero', { exit_code: 1 }),
  ]));
  C('live b: SIGKILL', failed(null, 'AGENT_SIGNAL_SIGKILL', [start(), rc('signal', { signal: 'SIGKILL' })],
    { status: { status: 'failed', error: null, errorCode: null, exitCode: null, signal: 'SIGKILL' } }));
  const s = 'API Error: 500 Internal server error (Meranti mock)';
  C('live c: stream error 500', failed(s, 'UPSTREAM_UNAVAILABLE', [
    start(), agent({ type: 'status', label: 'initializing' }), agent({ type: 'usage', isError: true }),
    ev('error', { message: s, error: { code: 'UPSTREAM_UNAVAILABLE', message: s, retryable: false } }),
    rc('stream_error', { exit_code: 1 }),
  ]));
  const w = 'Agent stalled without emitting any new output for 2s. The Meranti Yard run was stopped.';
  C('live d: inactivity watchdog', failed(w, 'AGENT_EXECUTION_FAILED', [start(), errEv(w), rc('exit_nonzero', { exit_code: 1 })],
    { terminalTrigger: 'inactivity_watchdog' }));
}

// One error text, the generic code, a non-zero exit.
const textCases = [
  ['empty error exit 1', '', 'AGENT_EXIT_1'],
  ['rate limit 429', 'API Error: 429 Too Many Requests from the Meranti gateway'],
  ['rate limit word', 'rate_limit_error: slow down, Meranti Yard'],
  ['rate limit chinese', '速率限制: Meranti'],
  ['hard quota usage limit', 'Claude AI usage limit reached|1767225600'],
  ['hard quota insufficient_quota', 'insufficient_quota: Meranti Yard has no quota left'],
  ['hard quota resource exhausted', 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.'],
  ['workspace credits', 'Your workspace is out of credits. Add credits to continue.'],
  ['model window limit', 'You have reached the 5-hour usage limit for meranti-1. Try again after 2026-12-05T10:00:00Z.'],
  ['overloaded 529', 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'],
  ['5xx bad gateway', 'API Error: 502 Bad Gateway from the Meranti relay'],
  ['5xx service unavailable', 'HTTP 503 Service Unavailable'],
  ['econnreset', 'API Error: Unable to connect to API (ECONNRESET)'],
  ['connection reset by peer', 'Connection reset by peer while streaming the Meranti reply'],
  ['fetch failed', 'TypeError: fetch failed'],
  ['upstream request failed', 'Upstream request failed for the Meranti Yard model'],
  ['socket closed', 'API Error: The socket connection was closed unexpectedly.'],
  ['econnrefused', 'connect ECONNREFUSED 127.0.0.1:8787'],
  ['enotfound', 'getaddrinfo ENOTFOUND api.meranti.example'],
  ['certificate', 'unable to verify the first certificate'],
  ['proxy config', 'unsupported proxy protocol socks9'],
  ['sqlite', 'SQLite I/O error on the Meranti journal'],
  ['applocker', 'blocked by AppLocker policy'],
  ['timed out', 'Request timed out after 600s'],
  ['context deadline', 'context deadline exceeded'],
  ['acp stage timeout', 'ACP session/prompt timed out after 30000 ms'],
  ['first output deadline', 'Agent exited without emitting a first output within 60s'],
  ['readiness deadline', 'readiness deadline timed out for the Meranti runtime'],
  ['invalid api key', 'Invalid API key · Please run /login'],
  ['not logged in', 'Not logged in · Please run /login'],
  ['oauth expired', 'OAuth token has expired. Please obtain a new token.'],
  ['refresh token used', 'refresh token already used'],
  ['stale profile', 'Claude Code may be using a different or stale local profile'],
  ['missing env key', 'missing environment variable: ANTHROPIC_API_KEY'],
  ['credentials other env', 'credentials from a different local environment'],
  ['authentication required', 'Authentication required for Meranti Yard'],
  ['prompt too long', 'Prompt is too long'],
  ['entity too large', '413 Request Entity Too Large'],
  ['request_too_large code', '[code=request_too_large] body over limit'],
  ['context window', 'input exceeds the context window of meranti-1'],
  ['model not found', 'model: claude-meranti-9 not found'],
  ['selected model unavailable', 'The selected model is not available on your plan'],
  ['unknown option', "error: unknown option '--meranti-mode'"],
  ['model disabled', 'This model is disabled for Meranti Yard'],
  ['no models loaded', 'No models loaded. Run lms load first.'],
  ['unsupported model', 'unsupported model meranti-1'],
  ['provider routing', 'No endpoints found that support tool use'],
  ['cli not installed', 'Cannot find module @anthropic-ai/claude-code'],
  ['spawn enoent', 'Error: spawn /opt/meranti/bin/claude ENOENT'],
  ['windows not recognized', "'node' is not recognized as an internal or external command"],
  ['spawn eperm', 'spawn failed: spawn EPERM'],
  ['spawn enoexec', 'spawn failed: spawn ENOEXEC'],
  ['spawn ebadf', 'spawn failed: spawn EBADF'],
  ['spawn other', 'spawn failed: spawn EIO'],
  ['permission not found', 'PermissionNotFoundError: Permission request not found'],
  ['permission 404', 'permissions/per_abc123 returned HTTP 404'],
  ['tool failed', 'tool Bash failed: exit 2 in the Meranti Yard checkout'],
  ['mcp error', 'MCP server meranti-docs error: request failed'],
  ['plugin artifact missing', 'Plugin authoring ended before generating the required generated-plugin artifacts'],
  ['resume no conversation', 'No conversation found with session ID: 7c9e6679-7425-40de-944b-e07fc1f90ae7'],
  ['resume session not found', 'session meranti-42 not found'],
  ['empty response', 'Claude returned an empty response'],
  ['account suspended', 'Account temporarily suspended\nWe detected abnormal payment risk on this account.'],
  ['credential refresh contention', 'OAuth refresh aborted: another Claude process is refreshing it; wait or sign in again'],
  ['git bash missing', 'Claude Code on Windows requires git-bash'],
  ['config invalid', 'Error loading config.toml: unknown variant \u0060fast\u0060, expected one of'],
  ['bundled binary missing', 'bundled OpenCode binary is missing'],
  ['handshake refusal', 'json-rpc id 2: Internal error'],
  ['post-session protocol error', 'json-rpc id 7: Internal error'],
  ['acp frame too large', 'ACP input line exceeds maximum size'],
  ['fabricated role marker', 'model emitted fabricated role marker'],
  ['bun crash', 'Bun v1.2.3 (macOS arm64)\npanic(main thread): Segmentation fault at address 0x0'],
  ['stack buffer overrun', 'exit status 0xc0000409'],
  ['cpu no avx2', 'CPU: no_avx2 sse42'],
  ['provider credential fault', 'upstream_provider_unauthenticated: Upstream provider credentials are missing or invalid.'],
  ['tool principal auth', 'gh: not authenticated, run gh auth login'],
  ['npm err auth', 'npm ERR! code E401 unauthorized for the Meranti registry'],
  ['own agent auth line', 'claude: not authenticated'],
  ['amr balance text', 'insufficient balance on the Meranti wallet'],
  ['amr tier text', 'tier_model_not_entitled'],
  ['amr auth code', 'error auth_required: please reconnect AMR Cloud'],
  ['amr invalid session', 'invalid session token for Meranti'],
  ['acp method not auth', 'invalid session/new response from agent'],
  ['pdf media type', 'source.media_type: Invalid enum value. Expected image/png, received application/pdf'],
  ['tool schema', 'function_declarations[0].name: Invalid function name'],
  ['tokenize', 'Failed to tokenize the prompt'],
  ['function not found', '{"status": 404} Function "meranti_lookup" Not found for account'],
  ['bad request', '400 Bad Request: validation error'],
  ['region', 'Country, region, or territory not supported'],
  ['high demand', 'The model is experiencing high demand'],
  ['stdin eof', 'stdin: write EOF'],
  ['qoder stop', 'Qoder run failed: stop_sequence'],
  ['plain unknown text', 'The Meranti Yard crane stopped'],
  ['stalled', 'The agent stalled'],
  ['membership text non-amr', 'tier_limit_exceeded: membership concurrency limit exceeded'],
];
for (const [name, text, code = 'AGENT_EXECUTION_FAILED'] of textCases) {
  C('text: ' + name, failed(text || null, code, [start(), ...(text ? [errEv(text, code)] : []), rc('exit_nonzero', { exit_code: 1 })]));
}

// Error codes with no text.
for (const code of ['AGENT_EXECUTION_FAILED', 'UPSTREAM_UNAVAILABLE', 'AGENT_AUTH_REQUIRED', 'AGENT_PROMPT_TOO_LARGE', 'DAEMON_RESTARTED',
  'RATE_LIMITED', 'AGENT_CONNECTION_DROPPED', 'TIMEOUT', 'AGENT_UNAVAILABLE', 'AGENT_TERMINATED_UNKNOWN', 'AGENT_EXIT_2', 'AGENT_EXIT_130',
  'OD_NEXT_TASK_BLOCKED', 'AMR_INSUFFICIENT_BALANCE', 'AMR_TIER_UPGRADE_REQUIRED', 'AMR_AUTH_REQUIRED', 'AMR_MODEL_UNAVAILABLE', 'UNAUTHORIZED',
  ' agent_exit_3 ', 'SOMETHING_ELSE']) {
  C('code: ' + code.trim(), failed(null, code, [start()]));
}
// Signals.
for (const signal of ['SIGKILL', 'SIGTERM', 'SIGSEGV', 'SIGINT', 'SIGABRT', 'SIGBUS', 'SIGHUP']) {
  C('signal code: ' + signal, failed(null, 'AGENT_SIGNAL_' + signal, [start(), rc('signal', { signal })],
    { status: { status: 'failed', error: null, errorCode: null, exitCode: null, signal } }));
}
C('signal only on status', failed(null, 'AGENT_EXECUTION_FAILED', [start(), rc('signal', { signal: 'SIGKILL' })],
  { status: { status: 'failed', error: null, errorCode: null, exitCode: null, signal: 'SIGKILL' } }));
C('sigkill with stale-profile text', failed('stale local profile', 'AGENT_SIGNAL_SIGKILL', [start()]));
C('sigkill with timeout text', failed('Request timed out', 'AGENT_SIGNAL_SIGKILL', [start()]));
C('sigint with disconnect text', failed('stream disconnected before completion', 'AGENT_SIGNAL_SIGINT', [start()]));
C('exit 130 with disconnect text', failed('stream disconnected before completion', 'AGENT_EXIT_130', [start()]));
C('sigterm crash text', failed('Bun v1.2.3 Illegal instruction', 'AGENT_SIGNAL_SIGTERM', [start()]));

// Close reasons.
for (const reason of ['stream_error', 'exit_nonzero', 'fatal_rpc_error', 'empty_output', 'exit_0', 'signal']) {
  C('close reason: ' + reason, failed(null, 'AGENT_EXECUTION_FAILED', [start(), rc(reason)]));
}
C('fatal rpc with sigterm', failed(null, 'AGENT_SIGNAL_SIGTERM', [start(), rc('fatal_rpc_error')]));
C('fatal rpc retryable false', failed(null, 'AGENT_EXIT_1', [start(), ev('error', { message: 'x', error: { code: 'AGENT_EXECUTION_FAILED', retryable: false } }), rc('fatal_rpc_error')]));
C('empty output rate limited', failed('rate limit', 'RATE_LIMITED', [start(), rc('empty_output')]));

// Stages.
const stageEvents = {
  'no output': [],
  'thinking': [agent({ type: 'thinking_delta', delta: 'Measuring the Meranti berth' })],
  'text': [agent({ type: 'text_delta', delta: 'The Meranti Yard plan' })],
  'tool outstanding': [agent({ type: 'text_delta', delta: 'x' }), agent({ type: 'tool_use', id: 'toolu_1', name: 'Bash' })],
  'tool done': [agent({ type: 'tool_use', id: 'toolu_1', name: 'Bash' }), agent({ type: 'tool_result', toolUseId: 'toolu_1' })],
  'idless tools': [agent({ type: 'tool_use', name: 'Bash' }), agent({ type: 'tool_result' }), agent({ type: 'tool_use', name: 'Read' })],
  'artifact': [agent({ type: 'artifact', identifier: 'meranti' })],
  'live artifact': [ev('live_artifact', { id: 'la1' })],
};
for (const [name, extra] of Object.entries(stageEvents)) {
  C('stage upstream: ' + name, failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start(), ...extra, rc('exit_nonzero')]));
  C('stage timeout: ' + name, failed('Request timed out', 'AGENT_EXECUTION_FAILED', [start(), ...extra, rc('exit_nonzero')]));
}
C('stage exit after tool', failed(null, 'AGENT_EXIT_1', [start(), ...stageEvents['tool done']]));
C('cancel after text', { result: 'cancelled', status: { status: 'canceled' }, cancelOrigin: 'user_stop', agentId: 'claude', events: [start(), ...stageEvents.text] });

// Terminal triggers and cancels.
C('trigger first output deadline', failed('Request timed out', 'AGENT_EXECUTION_FAILED', [start()], { terminalTrigger: 'first_output_deadline' }));
C('trigger acp stage after tool', failed('ACP session/prompt timed out after 30000 ms', 'AGENT_EXECUTION_FAILED', [start(), ...stageEvents['tool done']]));
C('trigger on non-timeout', failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start()], { terminalTrigger: 'inactivity_watchdog' }));
C('daemon timeout verdict', failed('the stage ended', 'AGENT_EXIT_130', [start(), ev('error', { message: 'x', error: { code: 'AGENT_EXECUTION_FAILED', details: { kind: 'acp_stage_timeout' } } })]));
C('sigkill under verdict', failed(null, 'AGENT_SIGNAL_SIGKILL', [start(), ev('error', { message: 'x', error: { details: { kind: 'acp_stage_timeout' } } })]));
for (const origin of ['user_stop', 'daemon_shutdown', null]) {
  C('cancelled ' + origin, { result: 'cancelled', status: { status: 'canceled', error: null }, cancelOrigin: origin, agentId: 'claude', events: [start()] });
}
C('cancelled with trigger', { result: 'cancelled', status: { status: 'canceled' }, cancelOrigin: 'user_stop', terminalTrigger: 'stop_button', events: [] });
C('succeeded', { result: 'success', status: { status: 'succeeded' }, events: [start()] });

// Event shapes, attempts, hints.
C('stderr strings and objects', failed(null, 'AGENT_EXECUTION_FAILED', [start(), ev('stderr', '  plain stderr: Upstream request failed  '), ev('stderr', { text: 'second' }), rc('exit_nonzero')]));
C('nested data message', failed(null, 'AGENT_EXECUTION_FAILED', [start(), ev('error', { error: { data: { message: 'Service Unavailable', statusCode: 503, isRetryable: false } } })]));
C('retryable hint false upstream', failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start(), ev('error', { message: 'Connection reset by peer', retryable: false })]));
C('earlier attempt ignored', failed(null, 'AGENT_EXIT_1', [start(), errEv('Prompt is too long'), start(), stderr('Connection reset by peer')]));
C('pending retry evidence', failed('Connection reset by peer', 'UPSTREAM_UNAVAILABLE', [start(), agent({ type: 'text_delta', delta: 'x' }), ev('run_retry_attempted', {}), errEv('usage limit reached')]));
C('pending resume evidence', failed('Request timed out', 'AGENT_EXECUTION_FAILED', [start(), ev('run_resume_attempted', {})]));
C('many stderr lines', failed(null, 'AGENT_EXIT_1', [start(), ...Array.from({ length: 30 }, (_, i) => stderr('Meranti line ' + i)), stderr('Request timed out')]));
C('no events at all', { result: 'failed', status: { status: 'failed', error: 'Connection reset by peer' } });
C('error code on status only', { result: 'failed', status: { status: 'failed', error: null, errorCode: 'RATE_LIMITED' }, events: [] });

// AMR, BYOK and Windows branches.
const amr = (text, code, events, extra = {}) => failed(text, code, events, { agentId: 'amr', ...extra });
C('amr continuation', amr(null, 'AGENT_EXECUTION_FAILED', [start({ streamFormat: 'acp-json-rpc' }), ev('error', { error: { details: { code: 'OPENCODE_COMPACTION_CONTINUATION_INCOMPLETE' } } })]));
C('amr membership', amr('tier_limit_exceeded: membership concurrency limit exceeded', 'AGENT_EXECUTION_FAILED', [start()]));
C('amr model window', amr('model_limit_exceeded: usage limit', 'AGENT_EXECUTION_FAILED', [start()]));
C('amr before execution', amr('json-rpc id 2: Internal error', 'AGENT_EXECUTION_FAILED', [start({ streamFormat: 'acp-json-rpc' })]));
C('amr prompt sent', amr('json-rpc id 2: Internal error', 'AGENT_EXECUTION_FAILED', [start(), agent({ type: 'status', label: 'waiting_for_first_output' }), agent({ type: 'text_delta', delta: 'Meranti' })]));
C('amr admission evidence', amr('insufficient balance', 'AGENT_EXECUTION_FAILED', [start()], { admissionEvidence: { attemptStarted: true, acp: true, promptSent: false } }));
C('admission evidence executed', failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start()], { admissionEvidence: { executionEvidenceSeen: true } }));
C('claude stdout executed', failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start(), ev('stdout', { chunk: 'Meranti' })]));
C('claude tool use executed', failed('Connection reset by peer', 'AGENT_EXECUTION_FAILED', [start(), agent({ type: 'tool_use', id: 't' })]));
{
  const msg = 'AMR model meranti-img is not available';
  const error = { code: 'AMR_MODEL_UNAVAILABLE', message: msg, details: { model: 'meranti-img', requestKind: 'chat_completions', supportedRequestKinds: ['image_generations'] } };
  C('amr model mismatch', amr(msg, 'AMR_MODEL_UNAVAILABLE', [start({ model: 'meranti-img' }), agent({ type: 'status', label: 'model', model: 'meranti-img' }), ev('error', { message: msg, error })]));
  C('amr model no mismatch', amr(msg, 'AMR_MODEL_UNAVAILABLE', [start({ model: 'meranti-img' }), agent({ type: 'status', label: 'model', model: 'other' }), ev('error', { message: msg, error })]));
}
C('provider verdict over policy', failed('usage limit reached', 'UPSTREAM_UNAVAILABLE', [start()]));
C('byok not found', failed('Not Found', 'AGENT_EXECUTION_FAILED', [start()], { agentId: 'byok-opencode' }));
C('byok stream not found', failed('opencode session error: request Not Found', 'AGENT_EXECUTION_FAILED', [start()], { agentId: 'byok-opencode' }));
C('claude bare not found', failed('Not Found', 'AGENT_EXECUTION_FAILED', [start()]));
C('windows too old', failed('start opencode server: exit status 0xc0000139', 'AGENT_EXECUTION_FAILED', [start()], { hostOs: { platform: 'win32', release: '10.0.16299' } }));
C('windows new enough', failed('start opencode server: exit status 0xc0000139', 'AGENT_EXECUTION_FAILED', [start()], { hostOs: { platform: 'win32', release: '10.0.19045' } }));
C('cpu illegal instruction in startup', failed('start opencode server: exit status 0xc000001d', 'AGENT_EXECUTION_FAILED', [start()]));
C('preflight incompatible', failed("unknown option '--effort'", 'AGENT_EXECUTION_FAILED', [start(), ev('diagnostic', { type: 'model_capability_preflight', status: 'incompatible' })]));

// ---- isResumableFailure -------------------------------------------------------------------------
for (const [cat, detail, retryable] of [['upstream_unavailable', 'stream_disconnected', true], ['upstream_unavailable', 'upstream_5xx', true],
  ['upstream_unavailable', 'network_error', false], ['upstream_unavailable', 'upstream_client_error', true], ['timeout', 'inactivity_timeout', true],
  ['timeout', 'timeout', true], ['process_exit', 'signal_killed', false], ['upstream_unavailable', 'provider_routing_error', 1]]) {
  add('resumable', cat + '/' + detail + '/' + retryable, { failure_category: cat, failure_detail: detail, retryable });
}

// ---- retry policy -------------------------------------------------------------------------------
const fail = (failure_category, failure_detail, failure_stage = 'first_token_wait', retryable = true) => ({ failure_category, failure_detail, failure_stage, retryable });
const R = (name, input, random = 0.5) => add('safe_retry', name, input, random);
R('first attempt upstream', { result: 'failed', attemptCount: 0, failure: fail('upstream_unavailable', 'network_error') });
R('first attempt random 0', { result: 'failed', attemptCount: 0, failure: fail('upstream_unavailable', 'stream_disconnected') }, 0);
R('first attempt random 0.999', { result: 'failed', attemptCount: 0, failure: fail('upstream_unavailable', 'upstream_5xx') }, 0.999);
R('rate limit backoff', { result: 'failed', attemptCount: 0, failure: fail('rate_limit', 'rate_limit_429', 'session_init') }, 0.5);
R('rate limit backoff random 0.999', { result: 'failed', attemptCount: 0, failure: fail('rate_limit', 'rate_limit_429', 'session_init') }, 0.999);
R('third attempt allowed by max 5', { result: 'failed', attemptCount: 3, maxAttempts: 5, failure: fail('rate_limit', 'rate_limit_429', 'session_init') }, 0.25);
R('cap', { result: 'failed', attemptCount: 9, maxAttempts: 20, failure: fail('upstream_unavailable', 'network_error') }, 1);
R('attempt limit reached', { result: 'failed', attemptCount: 1, failure: fail('upstream_unavailable', 'network_error') });
R('not failed', { result: 'success', failure: fail('upstream_unavailable', 'network_error') });
R('cancel requested', { result: 'failed', sideEffects: { cancelRequested: true }, failure: fail('upstream_unavailable', 'network_error') });
R('visible output', { result: 'failed', sideEffects: { userVisibleOutputSeen: true }, failure: fail('upstream_unavailable', 'network_error') });
R('tool call', { result: 'failed', sideEffects: { toolCallSeen: true }, failure: fail('upstream_unavailable', 'network_error') });
R('artifact write', { result: 'failed', sideEffects: { artifactWriteSeen: true }, failure: fail('upstream_unavailable', 'network_error') });
R('live artifact', { result: 'failed', sideEffects: { liveArtifactSeen: true }, failure: fail('upstream_unavailable', 'network_error') });
R('missing failure', { result: 'failed' });
R('hard quota', { result: 'failed', failure: fail('rate_limit', 'hard_quota', 'session_init', false) });
R('non retryable category', { result: 'failed', failure: fail('auth', 'auth_required', 'session_init', false) });
R('client error', { result: 'failed', failure: fail('upstream_unavailable', 'upstream_client_error') });
R('not retryable', { result: 'failed', failure: fail('upstream_unavailable', 'network_error', 'first_token_wait', false) });
R('timeout unsafe stage', { result: 'failed', failure: fail('timeout', 'timeout', 'child_close') });
R('timeout first token', { result: 'failed', failure: fail('timeout', 'inactivity_timeout') });
R('empty output no stage', { result: 'failed', failure: { failure_category: 'empty_output', failure_detail: 'empty_output', retryable: true } });
R('empty output late', { result: 'failed', failure: fail('empty_output', 'empty_output', 'child_close') });
R('protocol error at init', { result: 'failed', failure: fail('process_exit', 'agent_protocol_error', 'session_init') });
R('protocol error later', { result: 'failed', failure: fail('process_exit', 'agent_protocol_error', 'child_close') });
R('session resume expired', { result: 'failed', failure: fail('process_exit', 'session_resume_expired', 'session_init') });
R('stream error', { result: 'failed', failure: fail('process_exit', 'stream_error', 'child_close') });
R('exit nonzero', { result: 'failed', failure: fail('process_exit', 'exit_nonzero', 'child_close', false) });
R('continuation under limit', { result: 'failed', failure: fail('process_exit', 'continuation_incomplete', 'post_tool_resume', false) });
R('continuation at limit', { result: 'failed', attemptCount: 1, failure: fail('process_exit', 'continuation_incomplete', 'post_tool_resume', false) });
R('missing category', { result: 'failed', failure: { failure_detail: 'x', retryable: true } });
R('max attempts null', { result: 'failed', maxAttempts: null, failure: fail('upstream_unavailable', 'network_error') });
R('attempt count junk', { result: 'failed', attemptCount: '2', maxAttempts: 2.7, failure: fail('upstream_unavailable', 'network_error') });
const P = (name, input) => add('post_tool', name, input, 0.5);
const pt = (extra = {}) => ({ result: 'failed', continuationAttemptCount: 0, totalRetryAttemptCount: 0, supportsNativeSessionContinue: true, hasNativeSession: true,
  sideEffects: { toolCallSeen: true }, failure: fail('upstream_unavailable', 'stream_disconnected', 'post_tool_resume'), ...extra });
P('continue after tool', pt());
P('continue inactivity', pt({ failure: fail('timeout', 'inactivity_timeout', 'post_tool_resume'), totalRetryAttemptCount: 1 }));
P('no tool call', pt({ sideEffects: {} }));
P('no native session', pt({ hasNativeSession: false }));
P('not supported', pt({ supportsNativeSessionContinue: false }));
P('at limit', pt({ continuationAttemptCount: 1 }));
P('wrong stage', pt({ failure: fail('upstream_unavailable', 'stream_disconnected', 'first_token_wait') }));
P('not retryable', pt({ failure: fail('upstream_unavailable', 'stream_disconnected', 'post_tool_resume', false) }));
P('amr continuation verified', pt({ failure: fail('process_exit', 'continuation_incomplete', 'post_tool_resume', false), hasVerifiedAmrContinuation: true, maxAttempts: 2 }));
P('amr continuation unverified', pt({ failure: fail('process_exit', 'continuation_incomplete', 'post_tool_resume', false) }));
P('cancelled', pt({ sideEffects: { toolCallSeen: true, cancelRequested: true } }));
for (const [attempt, category, r] of [[1, 'rate_limit', 0], [1, 'upstream_unavailable', 0.5], [2, 'rate_limit', 0.999], [4, 'timeout', 0.3], [0, 'rate_limit', 0.7], [10, 'rate_limit', 0.1], [1, 'timeout', 1.5], [3.9, 'x', -1]]) {
  add('backoff', attempt + ' ' + category + ' ' + r, { attempt, category }, r);
}

// ---- run result, error code, close reason, analytics, payloads -----------------------------------
for (const s of ['succeeded', 'canceled', 'failed', 'running']) add('run_result', s, s);
for (const [name, status] of [['succeeded', { status: 'succeeded', errorCode: 'X' }], ['cancelled plain', { status: 'canceled' }],
  ['cancelled with code', { status: 'canceled', errorCode: 'AGENT_EXECUTION_FAILED' }], ['explicit code', { status: 'failed', errorCode: 'UPSTREAM_UNAVAILABLE', exitCode: 1 }],
  ['signal', { status: 'failed', errorCode: null, signal: 'SIGKILL', exitCode: null }], ['exit 1', { status: 'failed', exitCode: 1 }],
  ['exit -2', { status: 'failed', exitCode: -2 }], ['exit 0 unknown', { status: 'failed', exitCode: 0 }], ['nothing', { status: 'failed' }],
  ['empty code falls through', { status: 'failed', errorCode: '', exitCode: 3 }]]) {
  add('error_code', name, status);
}
for (const [name, i] of [['pending', { pending: 'fatal_rpc_error', status: 'failed', code: 1 }], ['cancel requested', { cancelRequested: true, status: 'failed', code: 1 }],
  ['canceled status', { status: 'canceled', code: 0 }], ['signal', { status: 'failed', signal: 'SIGKILL' }], ['exit 0', { status: 'failed', code: 0 }],
  ['exit 1', { status: 'failed', code: 1 }], ['unknown', { status: 'failed' }], ['empty pending', { pending: '', status: 'failed', code: 2 }]]) {
  add('rpc_close', name, i);
}
const decision = { retryAttemptIndex: 1, retryMaxAttempts: 1, retryStrategy: 'same_run_transient' };
add('analytics', 'chat run', { runProjectKind: 'prototype', projectId: 'p-meranti', conversationId: 'c-1', run: { id: 'r-1', projectId: 'p-x', conversationId: 'c-x' },
  agentProviderId: 'claude', modelId: 'default', decision, failure: { failure_category: 'upstream_unavailable', failure_detail: 'network_error', failure_stage: 'first_token_wait' }, errorCode: 'AGENT_EXECUTION_FAILED' });
add('analytics', 'design system run', { runProjectKind: 'design_system', run: { id: 'r-2', projectId: 'p-2' }, agentProviderId: 'claude', modelId: 'meranti-1',
  decision, failure: { failure_category: 'timeout', failure_detail: 'inactivity_timeout', failure_stage: 'child_close', terminal_trigger: 'inactivity_watchdog' } });
add('analytics', 'design system id', { runProjectKind: null, designSystemId: 'ds-meranti', run: { id: 'r-3', projectId: 'p-3', conversationId: null }, agentProviderId: null, modelId: null, decision: {} });
add('analytics', 'no failure', { projectId: 7, conversationId: 8, run: { id: 'r-4', projectId: 'p-4', conversationId: 'c-4' }, decision });
add('sse', 'plain', { code: 'AGENT_EXECUTION_FAILED', message: 'Meranti failed', init: {} });
add('sse', 'retryable details', { code: 'AGENT_CONNECTION_DROPPED', message: 'lost', init: { retryable: true, details: { detail: 'd' } } });
add('sse', 'init overrides code', { code: 'A', message: 'm', init: { retryable: false, code: 'B', extra: [1, 2] } });
for (const [name, i] of [['plain', { agentId: 'claude', message: '  Meranti stream broke  ', failureText: '' }], ['empty', { agentId: 'claude', message: '   ', failureText: 'x' }],
  ['bufio opencode', { agentId: 'opencode', message: 'bufio.Scanner: token too long', failureText: 'opencode' }],
  ['bufio json-rpc claude', { agentId: 'claude', message: 'bufio.Scanner: token too long (opencode)', failureText: 'json-rpc id 4: x' }],
  ['bufio without opencode', { agentId: 'claude', message: 'bufio.Scanner: token too long', failureText: '' }],
  ['antigravity quota', { agentId: 'antigravity', message: 'RESOURCE_EXHAUSTED', failureText: 'Individual quota reached.' }]]) {
  add('rewrite', name, i);
}

// ---- diagnoseClaudeCliFailure -------------------------------------------------------------------
const D = (name, extra) => add('diagnose', name, { agentId: 'claude', exitCode: 1, signal: null, stderrTail: '', stdoutTail: '', env: {}, resolvedBin: '/opt/meranti/bin/claude', ...extra });
const base = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787' };
D('not claude', { agentId: 'codex', stderrTail: 'Not logged in' });
D('exit 0', { exitCode: 0 });
D('custom refused', { env: base, stderrTail: 'connect ECONNREFUSED 127.0.0.1:8787' });
D('dropped', { stderrTail: 'API Error: The socket connection was closed unexpectedly.' });
D('dropped custom', { env: base, stderrTail: 'API Error: Unable to connect to API (ECONNRESET)' });
D('dropped custom openclaude', { env: base, resolvedBin: 'C:\\Tools\\OpenClaude.EXE', stderrTail: 'socket hang up' });
D('dropped openclaude', { resolvedBin: '/usr/bin/openclaude', stderrTail: 'fetch failed' });
D('auth', { stderrTail: 'Invalid API key \u00b7 Please run /login' });
D('auth config dir', { env: { claude_config_dir: ' /home/meranti/.claude-b ' }, stdoutTail: '{"type":"result","is_error":true,"result":"Not logged in"}' });
D('auth custom', { env: base, stderrTail: 'HTTP 401 unauthorized' });
D('auth openclaude', { resolvedBin: '/opt/openclaude.cmd/', stderrTail: 'authentication failed' });
D('model custom', { env: base, stderrTail: 'The selected model is not available' });
D('model no custom', { stderrTail: 'The selected model is not available' });
D('windows creds', { stderrTail: 'credential manager lookup was empty under WSL' });
D('config stale', { stderrTail: 'profile is stale' });
D('config stale dir', { env: { CLAUDE_CONFIG_DIR: '/m' }, stderrTail: 'session expired' });
D('empty exit 1', {});
D('empty exit 1 custom', { env: base });
D('empty exit 1 dir', { env: { CLAUDE_CONFIG_DIR: '/m' } });
D('empty exit 1 openclaude', { resolvedBin: 'openclaude' });
D('empty exit 2', { exitCode: 2 });
D('mentions base url', { env: base, stderrTail: 'ANTHROPIC_BASE_URL rejected the request body' });
D('signal no text', { exitCode: null, signal: 'SIGTERM' });
D('fake key redacted', { stderrTail: 'Invalid API key sk-test-FAKE0000FAKE0000FAKE0000FAKE0000 for Meranti \n\n  spaced   out', env: { ANTHROPIC_BASE_URL: 'https://relay.meranti.example' } });
D('long tail', { stderrTail: 'Not logged in. ' + 'Meranti Yard crane log line. '.repeat(20) });
D('nothing matches', { stderrTail: 'The Meranti crane is fine' });

// ---- auth classifiers ---------------------------------------------------------------------------
for (const [name, text] of [['empty', '   '], ['401', 'HTTP 401 Unauthorized'], ['exit code 401', 'process exited with exit code 401'], ['code colon 401', 'code: 401 from Meranti'],
  ['rate', 'Too many requests'], ['quota', 'You exceeded your current quota'], ['429', 'status 429'], ['overloaded', 'overloaded_error'], ['503', 'HTTP/1.1 503'],
  ['5xx phrase', '502 bad gateway'], ['tool auth then 503', 'gh: not authenticated\nHTTP 503'], ['platform credential', 'upstream_provider_forbidden'],
  ['plain', 'The Meranti crane stopped'], ['login path', 'Run /login to continue'], ['vela 401 label', 'Error: list Link models: API request failed with status 401: invalid_api_key']]) {
  add('service', name, text);
}
for (const [name, text] of [['gh', 'gh: not authenticated'], ['npm', 'npm ERR! code E401 Unauthorized'], ['tool marker', 'tool Bash failed: not authenticated'],
  ['mcp', 'mcp server: authentication required'], ['severity label', 'Error: unauthorized'], ['own agent', 'dsh: MISSING_CREDENTIAL: no api key'],
  ['no prefix', 'not authenticated'], ['crlf lines', 'ok\r\ncurl: (22) HTTP 401 unauthorized\r\n'], ['status label speaker', 'Unauthorized: token'], ['empty', '']]) {
  add('tool_principal', name, text);
}
for (const [agentId, name, text] of [['claude', 'json false', '{"loggedIn": false}'], ['claude', 'json true', '{"authenticated": true, "message": "not logged in"}'],
  ['claude', 'not logged in', 'Not logged in · Please run /login'], ['claude', 'please sign in', 'Please sign-in again'], ['claude', 'auth required', 'Authentication required'],
  ['claude', 'expired token', 'OAuth token has expired'], ['claude', 'text true', 'status "authenticated" : true but not authenticated'], ['claude', 'none', 'The Meranti crane'],
  ['claude', 'json null', 'null'], ['claude', 'empty', ''], ['cursor-agent', 'cursor', 'Cursor: not logged in'], ['deepseek', 'deepseek', 'DEEPSEEK_API_KEY not set'],
  ['deepseek-harness', 'dsh', 'MISSING_CREDENTIAL'], ['antigravity', 'agy', 'Error: authentication timed out.'], ['reasonix', 'reasonix', '~/.reasonix/config.json missing apiKey'],
  ['codex', 'other agent', 'Not logged in']]) {
  add('agent_auth', agentId + ' ' + name, { agentId, text });
}

// ---- handshake guidance, refusal ----------------------------------------------------------------
const refusal = 'json-rpc id 2: Internal error';
add('handshake', 'refusal nested', { payload: { message: refusal, error: { code: 'AGENT_EXECUTION_FAILED', message: refusal, retryable: true, details: { rpc: 2 } } }, agentName: 'Claude Code' });
add('handshake', 'refusal top message', { payload: { message: '  ' + refusal + '  ', error: { code: 'X' } }, agentName: '  ' });
add('handshake', 'refusal no name', { payload: { message: refusal } });
add('handshake', 'auth handshake kept', { payload: { message: 'json-rpc id 2: Authentication required', error: { code: 'X', message: 'json-rpc id 2: Authentication required' } }, agentName: 'Claude Code' });
add('handshake', 'post session kept', { payload: { message: 'json-rpc id 5: Internal error' }, agentName: 'Claude Code' });
add('handshake', 'not an object', { payload: 'json-rpc id 2: Internal error', agentName: 'Claude Code' });
add('handshake', 'details array', { payload: { message: refusal, error: { message: refusal, details: ['a'] } }, agentName: 'Claude Code' });
for (const [name, text] of [['refusal', refusal], ['id 1', 'json-rpc id 1: Method not found'], ['id 3', 'json-rpc id 3: Internal error'], ['auth', 'json-rpc id 2: Not logged in'],
  ['managed runtime', 'json-rpc id 2: start opencode server: port in use'], ['crash', 'json-rpc id 2: exit status 0xc0000409'], ['plain', 'Internal error'],
  ['huge id', 'json-rpc id 99999999999999999999: Internal error']]) {
  add('refusal', name, text);
}

// ---- stderr tail --------------------------------------------------------------------------------
const lines = (n) => Array.from({ length: n }, (_, i) => 'Meranti Yard log ' + (i + 1)).join('\n');
for (const [name, text] of [['empty', ''], ['whitespace', '  \n \n'], ['one line', 'mock claude: the upstream request failed\n'], ['20 lines', lines(20)],
  ['25 lines', lines(25) + '\n'], ['crlf', 'first\r\nsecond\r\n\r\n'], ['long multibyte', '码头'.repeat(1500) + 'é'.repeat(10)],
  ['long ascii 25 lines', (('x'.repeat(300) + '\n').repeat(25))], ['fake key', 'auth failed for key sk-test-FAKE0000FAKE0000FAKE0000FAKE0000\nmeranti'],
  ['bearer', 'Authorization: Bearer FAKEtokenFAKEtokenFAKEtoken1234']]) {
  add('stderr_tail', name, text);
}

// ---- resume policy ------------------------------------------------------------------------------
const resume = (name, extra) => add('resume_policy', name, { agentId: 'claude', isResuming: true, resumeSessionId: 'sess-meranti-1', stderr: '', stdout: '', ...extra });
resume('no conversation', { stderr: 'No conversation found with session ID: sess-meranti-1' });
resume('session x not found', { stderr: 'Error: session sess-meranti-1 not found' });
resume('structured result', { stdout: '{"type":"system"}\n{"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":0,"duration_api_ms":0,"result":""}\n' });
resume('structured result string zero', { stdout: '  {"type":"result","is_error":true,"num_turns":"0","duration_api_ms":null}' });
resume('genuine in-turn failure', { stdout: '{"type":"result","is_error":true,"num_turns":1,"duration_api_ms":5210}' });
resume('not resuming', { isResuming: false, stderr: 'No conversation found with session ID: x' });
resume('no session id', { resumeSessionId: '', stderr: 'No conversation found with session ID: x' });
resume('stdout prose only', { stdout: 'No conversation found with session ID' });
resume('bad json line', { stdout: '{"result" oops' });
resume('codex', { agentId: 'codex', stderr: 'Error: thread/resume: thread/resume failed: no rollout found for thread id t-1' });
resume('opencode', { agentId: 'opencode', stderr: 'Error: Session not found' });
resume('amr', { agentId: 'amr', stdout: '{"error":{"data":{"kind" : "resume_failed"}}}' });
resume('dsh undefined stderr', { agentId: 'deepseek-harness', stderr: undefined, stdout: 'DSH_PROFILE_RESUME_REJECTED' });

// ---- failed close -------------------------------------------------------------------------------
const close = (name, extra) => add('failed_close', name, { agentId: 'claude', agentName: 'Claude Code', exitCode: 1, signal: null, stderrTail: '', stdoutTail: '', env: {}, resolvedBin: '/opt/meranti/bin/claude', ...extra });
close('diagnosis wins', { stderrTail: 'API Error: Unable to connect to API (ECONNRESET)' });
close('diagnosis with service code', { stderrTail: 'Invalid API key · Please run /login' });
close('empty exit 1', {});
close('service code only', { agentId: 'codex', agentName: 'Codex', stderrTail: '  HTTP 429 too many requests  ' });
close('rewrite plain', { agentId: 'codex', agentName: 'Codex', stdoutTail: 'The Meranti crane stopped' });
close('handshake refusal', { agentId: 'devin', agentName: 'Devin', stderrTail: 'json-rpc id 2: Internal error' });
close('nothing', { agentId: 'codex', agentName: 'Codex' });
close('exit 0 claude with output', { exitCode: 0, stderrTail: 'The Meranti crane stopped' });

for (const c of cases) {
  Math.random = () => c.random ?? 0;
  c.output = JSON.stringify(fns[c.fn](structuredClone(c.input), c.random ?? 0)) ?? 'undefined';
}
Math.random = realRandom;

const golden = JSON.stringify({ cases }, null, 1) + '\n';
const write = process.argv.includes('--write');
const before = existsSync(target) ? readFileSync(target, 'utf8') : '';
if (write) {
  writeFileSync(target, golden);
  console.log('failure-golden: wrote ' + cases.length + ' cases to ' + target);
} else if (before === golden) {
  console.log('failure-golden: ' + cases.length + ' cases, golden current');
} else {
  console.error('failure-golden: the golden would change; run with --write and replay the Rust test');
  process.exit(1);
}
