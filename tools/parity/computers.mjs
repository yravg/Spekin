// The made-up computers the live model lists are recorded and replayed in (card OD-B6): every agent
// the engine asks for models, once with a live list, once failing, once hanging and once not
// installed. The fakes answer only the exact commands the engine runs (anything else exits 64) and
// name only made-up models. POSIX sh.

const echo = (line) => "echo '" + line + "'";
/** The answer printed exactly as written. */
const print = (text) => "cat <<'SPK_END'\n" + text + '\nSPK_END';
const json = (value) => JSON.stringify(value);
/** Takes its time: `exec` leaves no second process behind when the probe is stopped. */
const hang = 'exec sleep 600';
const fail = (message, code = 1) => "echo '" + message + "' >&2; exit " + code;

/** An ACP request line must name its method, or the fake gives up. */
const hear = (method) => 'read -r line || exit 64\ncase "$line" in *\'"method":"' + method + '"\'*) ;; *) exit 64 ;; esac';
const hello = print(json({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }));
const reply = (result) => print(json({ jsonrpc: '2.0', id: 2, result }));
/** A whole handshake that ends with `answer`. */
const acp = (answer, greeting = hello) => [hear('initialize'), greeting, hear('session/new'), answer].join('\n');
const offered = (current, ...models) => ({ sessionId: 'meranti', models: { currentModelId: current, availableModels: models.map(([modelId, name]) => ({ modelId, ...(name ? { name } : {}) })) } });

const DSH_PROBE = json({ v: 1, type: 'probe', runtime: 'open-design', protocol_version: 1, plugin_version: '0.4.0', capabilities: { session_resume: true, session_cancel: true, structured_events: true } });
const dshModels = json({
  v: 1,
  type: 'models',
  runtime: 'open-design',
  models: [
    { provider: 'meranti', provider_name: 'Meranti Cloud', id: 'keel-1', name: 'Keel 1', reasoning_options: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High', default: true }, { id: 'low', name: 'Low again' }] },
    { provider: 'meranti', provider_name: 'Meranti Cloud', id: 'keel-2', name: 'Keel 2', reasoning_options: [] },
    { provider: 'meranti', provider_name: 'Meranti Cloud', id: 'keel-2', name: 'Keel 2 again' },
  ],
});

const CODEX_MODELS = json({
  models: [
    { slug: 'meranti-keel', display_name: 'Meranti Keel', additional_speed_tiers: ['fast', ' '] },
    { slug: 'meranti-mast', name: 'Meranti Mast', service_tiers: [{ id: 'flex', name: 'Flex' }, { id: 'flex', label: 'Twice' }, { label: 'No id' }, { id: 'slow' }] },
    { slug: 'meranti-hidden', visibility: 'hidden' },
    { id: 'meranti-id-only' },
    { slug: '', id: 'meranti-empty-slug' },
    { slug: 'meranti-keel', display_name: 'Keel again' },
    'not a model',
  ],
});

const OPENCODE_MODELS = [
  '# models',
  'meranti/keel',
  '{',
  '  "id": "keel",',
  '  "cost": { "input": 1 },',
  '  "variants": { "low": {}, "high": {}, "max": {}, "not valid": {} }',
  '}',
  'meranti/mast',
  'a line that names nothing',
  'meranti/keel',
  'teak/hull:free',
  '{"variants":[]}',
  'teak/deck@2026',
  '{ cut off',
].join('\n');

// Ids chosen to show the engine's order (marks, digits, case) and its id rewriting.
const AMR_CATALOG = json({
  source: 'remote',
  data: [
    { id: 'vela/public_model_teak_hull', enabled: false },
    { id: 'teak-10', pricing: { input: 0.4, output: 2 } },
    { id: 'teak-9', inputPriceUsdPerMillion: '1', output_price_usd_per_million: 4, context_length: 128000 },
    { id: 'teak.9', metadata: { cost: 'low', capability: 'advanced', contextWindowTokens: 32000 } },
    { id: 'teak:9', input_cost_per_token: 0.000003, completion_cost_per_token: 0.000015 },
    { id: 'Teak-9' },
    { id: 'teak/9', default: true },
    { id: 'claude_teak' },
    { id: 'meranti-preview' },
    { id: 'meranti-4.6' },
    { id: 'glm-meranti' },
    { id: 'seedream-meranti' },
    { id: 'gpt-image-meranti' },
    { id: 'teak-9' },
    { id: '' },
    { name: 'no id' },
  ],
});
// OpenCode's cached price catalog, which fills what vela leaves out.
const OPENCODE_PRICES = json({
  openrouter: { models: { 'z-ai/glm-meranti': { cost: { input: 9, output: 9 } }, 'meranti-4.6': { cost: { input: 2 } } } },
  opencode: {
    models: {
      'meranti-4-6': { cost: { input: 0.9, output: 3 }, context_length: 64000, capability: 'standard' },
      meranti: { cost: { input: 0.25 } },
      'second/slug': { id: 'vendor/claude-teak', pricing: { input: 5, output: 25 } },
      'first/slug': { id: 'vendor/claude-teak', pricing: { input: 7 } },
      'Teak-9': { cost: { output: 1 } },
    },
  },
});

const CODEBUDDY_HELP = [
  'Usage: codebuddy [options]',
  '  --model <model>        Model for the session.',
  '                         Currently supported: (meranti-keel, teak-hull,',
  '                         meranti-keel, default, teak-deck)',
  '  --help',
].join('\n');

/**
 * One entry per probed agent: its binary, the engine's arguments for the model list, the version it
 * prints, and what the probe does on each computer. `extra` answers its other commands.
 */
export const PROBES = [
  {
    id: 'codex', bin: 'codex', args: ['debug', 'models'], version: 'codex-cli 0.99.0',
    extra: { 'login status': echo('Logged in using ChatGPT') },
    live: print(CODEX_MODELS), failing: fail('error: unrecognized subcommand', 2), hanging: hang,
  },
  {
    id: 'opencode', bin: 'opencode', args: ['models', '--verbose'], version: '1.4.0',
    live: print(OPENCODE_MODELS), failing: print('meranti/partial') + '\n' + fail('provider registry unreachable'), hanging: print('meranti/partial') + '\n' + hang,
  },
  {
    id: 'cursor-agent', bin: 'cursor-agent', args: ['models'], version: '2026.11.01-fixture',
    extra: { status: echo('Logged in as a fixture') },
    live: print('Available models\n\nmeranti-auto - Meranti Auto\nteak-max\ndefault - again\n(a note)\nteak-max - twice'),
    failing: print('No models available for this account.'), hanging: hang,
  },
  {
    id: 'grok-build', bin: 'grok', args: ['models'], version: 'grok 0.9.0',
    live: print('You are logged in.\nAvailable models:\n  * grok-meranti-keel (default)\n  - grok-teak-reasoning\n    grok-teak-reasoning\n    teak-hull'),
    failing: fail('not signed in', 3), hanging: hang,
  },
  {
    id: 'pi', bin: 'pi', args: ['--list-models'], version: '0.50.0',
    live: print('provider  model       context\nmeranti   keel        200K\nlonely\n# comment\nmeranti   keel        twice\nteak      hull:large  1M'),
    failing: fail('no providers configured'), hanging: hang,
  },
  {
    id: 'codebuddy', bin: 'codebuddy', args: ['--help'], version: 'codebuddy 2.0.0',
    live: print(CODEBUDDY_HELP), failing: print('Usage: codebuddy [options]\n  --model <model>  Model for the session.'), hanging: hang,
  },
  {
    id: 'deepseek-harness', bin: 'dsh', args: ['--profile', 'open-design', '--models'], version: '0.1.2-rc.1',
    extra: { '--profile open-design --probe': print(DSH_PROBE) },
    live: print(dshModels), failing: print(dshModels + '\n' + dshModels), hanging: hang,
  },
  {
    id: 'amr', bin: 'vela', args: ['model', 'list', '--all', '--format', 'json'], version: 'vela 0.1.0',
    live: print(AMR_CATALOG),
    // A passing failure: the engine asks three times.
    failing: fail('catalog: upstream returned 503'), hanging: hang,
  },
  {
    id: 'devin', bin: 'devin', args: ['--permission-mode', 'dangerous', '--respect-workspace-trust', 'false', 'acp'], version: 'devin 1.0.0',
    live: acp(reply(offered('meranti-keel', ['meranti-keel', 'Meranti Keel'], ['teak-hull'], ['meranti-keel'], ['default'], [' ']))),
    failing: fail('not signed in'), hanging: hang,
  },
  {
    id: 'hermes', bin: 'hermes', args: ['acp', '--accept-hooks'], version: 'hermes 1.0.0',
    live: acp(reply({
      configOptions: [
        { id: 'mode', category: 'mode', options: [{ value: 'ask' }] },
        { id: 'model', type: 'select', currentValue: 'teak:hull', options: [{ value: 'teak:hull', name: 'Teak Hull' }, { id: 'meranti:keel' }, { value: 'teak:hull' }] },
      ],
      models: { availableModels: [{ modelId: 'not-this-one' }] },
    })),
    failing: acp(print(json({ jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'sign in first' } }))),
    hanging: [hear('initialize'), hello, hang].join('\n'),
  },
  {
    id: 'trae-cli', bin: 'traecli', args: ['acp', 'serve'], version: 'traecli 1.0.0',
    // A response printed over several lines.
    live: acp(print(JSON.stringify({ jsonrpc: '2.0', id: 2, result: offered('meranti-keel', ['meranti-keel'], ['teak-hull', 'Teak Hull']) }, null, 2))),
    failing: print('starting up...') + '\nexit 1', hanging: hang,
  },
  {
    id: 'kimi', bin: 'kimi', args: ['acp'], version: 'kimi 1.0.0',
    // Notices, logs and an internal error about something else come first.
    live: acp(
      [print('a log line'), print(json({ jsonrpc: '2.0', method: 'session/update', params: {} })), print(json({ jsonrpc: '2.0', id: 41, error: { code: -32603, message: 'cleanup' } })), reply(offered('teak-hull', ['teak-hull']))].join('\n'),
    ),
    failing: [hear('initialize'), print(json({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'internal' } }))].join('\n'),
    hanging: hang,
  },
  {
    id: 'kiro', bin: 'kiro-cli', args: ['acp'], version: 'kiro-cli 1.0.0',
    // A session that names no model is still an answer: the default alone.
    live: acp(reply({ sessionId: 'meranti' })), failing: [hear('initialize'), hello, 'exit 0'].join('\n'), hanging: hang,
  },
  {
    id: 'kilo', bin: 'kilo', args: ['acp'], version: 'kilo 1.0.0',
    live: acp(reply({ configOptions: [{ id: 'model', options: [] }], models: { availableModels: [{ modelId: 'meranti-keel' }] } })),
    failing: [hear('initialize'), print(json({ jsonrpc: '2.0', id: '1', result: {} })), 'exit 0'].join('\n'),
    hanging: [hear('initialize'), hello, hear('session/new'), print(json({ jsonrpc: '2.0', id: 7, result: {} })), hang].join('\n'),
  },
  {
    id: 'vibe', bin: 'vibe-acp', args: [], version: 'vibe 1.0.0',
    live: acp(reply(offered('meranti-keel', ['meranti-keel', 'meranti-keel']))), failing: print('not a protocol') + '\nexit 0', hanging: hang,
  },
  {
    id: 'reasonix', bin: 'reasonix', args: ['acp'], version: 'reasonix 1.0.0',
    // Names its model only when the engine's variables reached it.
    live: [
      hear('initialize'), hello, hear('session/new'),
      '[ -n "$REASONIX_ACP_SYSTEM_APPEND" ] || exit 64',
      'case "$REASONIX_HOME" in */.reasonix) ;; *) exit 64 ;; esac',
      reply(offered('teak-reasoner', ['teak-reasoner', 'Teak Reasoner'])),
    ].join('\n'),
    failing: acp(print(json({ jsonrpc: '2.0', id: 2, result: null }))), hanging: hang,
  },
];

export const COMPUTERS = ['live', 'failing', 'hanging', 'missing'];

/** A CLI that answers its version, its model probe as `computer` has it, and nothing else. */
function script({ args, version, extra = {}, ...probe }, computer) {
  const answers = { '--version': echo(version), ...extra, [args.join(' ')]: probe[computer] };
  return (
    '#!/bin/sh\n# Fake agent CLI for the parity gate (tools/parity/computers.mjs).\ncase "$*" in\n' +
    Object.entries(answers).map(([called, body]) => "  '" + called + "')\n" + body + '\n    ;;\n').join('') +
    '  *) exit 64 ;;\nesac\n'
  );
}

/** The computer's files: path under its home -> [content, mode]. */
export function computerFiles(computer) {
  if (!COMPUTERS.includes(computer)) throw new Error('no computer named ' + computer);
  if (computer === 'missing') return {};
  return {
    ...Object.fromEntries(PROBES.map((p) => ['bin/' + p.bin, [script(p, computer), 0o755]])),
    '.dsh/profiles/open-design/package.json': ['{}', 0o644],
    '.amr/opencode-cache/opencode/models.json': [OPENCODE_PRICES, 0o644],
  };
}

export const COMPUTER_CONFIG = { telemetry: { metrics: false, content: false, artifactManifest: false } };
