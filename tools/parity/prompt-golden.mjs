// OD-B10: the daemon's legacy prompt composer is the oracle for crates/spekin-server/src/runs/prompt.
// Needs the engine built (vendor/open-design/apps/daemon/dist, npm run app builds it).
//
// It writes these files from the compiled daemon:
//   - crates/spekin-server/src/runs/prompt/legacy.json: the daemon's prompt text the Rust composer
//     reads (the slim system prompt of a plain design run, cut at the two places a plain run's
//     inputs change it; the runtime tool, host protocol and workspace texts), taken out with
//     sentinel values so no text is typed by hand;
//   - crates/spekin-server/src/runs/golden/prompt.json: composed prompts, promptTelemetry and
//     promptCache for many inputs (locales, user instructions, secrets and paths in the message,
//     project files, tool token on and off, resumed turns), made with the daemon's own functions
//     and glued as server.ts startChatRun glues them for a plain run; and what the daemon's
//     intent-signal detectors say for a list of messages. The Rust tests replay both.
//
//   - OD-B11: crates/spekin-server/src/runs/prompt/od_next.json (the OD Next request bundle's text) and
//     crates/spekin-server/src/runs/golden/od_next.json (bundles, promptTelemetry and promptCache for
//     many inputs, glued from the daemon's functions), after checking the glue byte for byte against
//     real first turns of the compiled daemon (rollout on, mock claude); --write also keeps those real
//     turns in crates/spekin-server/tests/fixtures/od-b11-daemon-bundle.json.
//
//   node tools/parity/prompt-golden.mjs          check: exit 1 when either file is not what the daemon gives now
//   node tools/parity/prompt-golden.mjs --write  write them again
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { daemonEnv } from './daemon-env.mjs';
import { createAgentsFixture, fixtureEnv, linkNodeTools } from './fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const load = (name) => import(pathToFileURL(resolve(dist, name)).href);
const sys = await load('prompts/system.js');
const srv = await load('server.js');
const pi = await load('runtimes/chat-prompt-inputs.js');
const pt = await load('prompt-telemetry.js');
const asr = await load('agent-session-resume.js');
const runContext = await load('runtimes/chat-run-context.js');
const browser = await load('browser/browser-use-diagnostics.js');
const contracts = await import(pathToFileURL(resolve(root, 'vendor/open-design/packages/contracts/dist/index.mjs')).href);
// OD-B19 (card 3c): the inputs a turn's prompt is derived from (memory, MCP servers, latched intent signals).
const memory = await load('memory.js');
const mcpConfig = await load('mcp-config.js');
const mcpTokens = await load('mcp-tokens.js');
const toolBundle = await load('run-tool-bundle.js');
const daemonDb = await load('db.js');
const craft = await load('craft.js');

const SEP = '\n\n---\n\n';
// server.ts startChatRun, the legacy echo guard (not exported).
const ECHO_GUARD = '\n\n(Do not quote, restate, or echo the # Instructions block above in your reply. Begin your response with the answer to the # User request below.)';
const assetsPath = resolve(root, 'crates/spekin-server/src/runs/prompt/legacy.json');
const goldenPath = resolve(root, 'crates/spekin-server/src/runs/golden/prompt.json');
const must = (ok, what) => { if (!ok) throw new Error('prompt-golden: ' + what); };

/** composeDaemonSystemPrompt's inputs for a plain project, claude, design mode, no skill or design system. */
/** OD-B19: `extra` carries the conversation's latched intent signals and the personal memory. */
const system = (locale, userInstructions, extra = {}) => sys.composeSystemPrompt({
  agentId: 'claude',
  memoryBody: extra.memoryBody ?? '',
  memoryHooks: extra.memoryHooks ?? { profile: true, rewrite: true, verify: true },
  craftBody: extra.craftBody,
  craftSections: extra.craftSections,
  locale: typeof locale === 'string' ? locale : undefined,
  sessionMode: 'design',
  streamFormat: 'claude-stream-json',
  userInstructions,
  freeformDeckSignal: extra.deck === true,
  mediaHintSignal: extra.media === true,
  platformHintSignal: extra.platform === true,
  promptCoreVariant: 'slim',
});

// What a plain run sends as empty, checked once.
must(runContext.renderRunContextPrompt(undefined, null) === '', 'run context is not empty');
must(browser.renderBrowserUseUnavailablePrompt(null) === '', 'browser guard is not empty');
must(sys.renderConnectedExternalMcpDirective([]) === '', 'MCP directive is not empty');

// ---- the text, cut out with sentinels ----
const base = system(undefined, '');
const withLocale = system('zh-CN', '');
const localeAt = withLocale.indexOf('# UI locale override');
must(localeAt > 0 && base.startsWith(withLocale.slice(0, localeAt)), 'locale block position');
const localeEnd = withLocale.indexOf(SEP, localeAt);
const localeBlock = withLocale.slice(localeAt, localeEnd);
must(withLocale.slice(0, localeAt) + withLocale.slice(localeEnd + SEP.length) === base, 'locale block is not one insertion');
const withUser = system(undefined, 'SENTINEL-USER-TEXT');
const userAt = withUser.indexOf('\n\n## Custom instructions (user-level)');
const userEnd = withUser.indexOf('SENTINEL-USER-TEXT') + 'SENTINEL-USER-TEXT'.length;
must(userAt > localeAt && withUser.slice(0, userAt) + withUser.slice(userEnd) === base, 'user instructions block is not one insertion');
const template = (text, tag, name) => {
  const out = text.split('`' + tag + '`').join('`{{TAG}}`').split(name).join('{{NAME}}');
  must(!out.includes(tag) && !out.includes(name), 'locale template keeps ' + tag);
  return out;
};
const tool = (token) => srv.createAgentRuntimeToolPrompt('{{DAEMON_URL}}', token ? { token: 'x' } : null);
const [toolYes, toolNo] = [tool(true).split('\n'), tool(false).split('\n')];
const tokenAt = toolYes.findIndex((line, i) => line !== toolNo[i]);
must(tokenAt > 0 && toolYes.length === toolNo.length && toolYes.filter((l, i) => l !== toolNo[i]).length === 1, 'token line');
const host = contracts.renderChatTurnHostProtocolInstructions('{{KEY}}', 'ordinary', undefined);
const hostZh = contracts.renderChatTurnHostProtocolInstructions('{{KEY}}', 'ordinary', 'zh-CN');
const ruleDefault = 'Write them in the language the user is speaking, and keep each under 120 characters.';
must(host.nextSteps.includes('\n' + ruleDefault + '\n'), 'next-steps default rule');
const [ruleBefore, ruleAfter] = host.nextSteps.split(ruleDefault);
must(hostZh.nextSteps.startsWith(ruleBefore) && hostZh.nextSteps.endsWith(ruleAfter), 'next-steps locale rule position');
const ruleZh = hostZh.nextSteps.slice(ruleBefore.length, hostZh.nextSteps.length - ruleAfter.length);
const hint = pi.formatDesignFilesWorkspaceHint('{{CWD}}', [], []);
const snapshotAt = hint.indexOf('\n\nCurrent Design Files snapshot:');
const emptyLine = hint.split('\n').at(-1);

// OD-B19 (card 3c): the blocks a turn's derived inputs add, cut out the same way.
// The turn-variable blocks (signal-only platform contracts, the maybe-deck framework, the media
// dispatch hint) all land at one place near the end, in that order.
const lcs = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i += 1; return i; };
const deckOnly = system(undefined, '', { deck: true });
// The insertion is ambiguous over the characters the block and what follows it share; it is the
// place where the block starts its own section.
let turnAt = base.length - lcs(base, deckOnly);
while (turnAt < base.length && !(deckOnly.startsWith(SEP + '## ', turnAt) && base.startsWith(SEP + '## ', turnAt))) turnAt += 1;
const insertion = (text, at, what) => {
  const len = text.length - base.length;
  must(len > 0 && text.slice(0, at) === base.slice(0, at) && text.slice(at + len) === base.slice(at), what + ' is not one insertion');
  return text.slice(at, at + len);
};
const platformBlock = insertion(system(undefined, '', { platform: true }), turnAt, 'platform block');
const deckBlock = insertion(system(undefined, '', { deck: true }), turnAt, 'deck block');
const mediaBlock = insertion(system(undefined, '', { media: true }), turnAt, 'media block');
for (const b of [platformBlock, deckBlock, mediaBlock]) must(b.startsWith(SEP + '## '), 'a turn-variable block starts a section');
must(turnAt > userAt, 'turn-variable blocks after the custom instructions');
must(system(undefined, '', { deck: true, media: true, platform: true }) === base.slice(0, turnAt) + platformBlock + deckBlock + mediaBlock + base.slice(turnAt), 'turn-variable block order');
// Personal memory: between the direction index and the custom instructions; its two hooks.
const MEMORY_SENTINEL = 'SENTINEL-MEMORY-BODY';
const memoryText = (rewrite, verify) => insertion(system(undefined, '', { memoryBody: ' \n' + MEMORY_SENTINEL + '\t', memoryHooks: { profile: true, rewrite, verify } }), userAt, 'memory block');
const memoryBare = memoryText(false, false);
const memoryHead = memoryBare.slice(0, memoryBare.indexOf(MEMORY_SENTINEL));
const memoryEnd = memoryBare.slice(memoryHead.length + MEMORY_SENTINEL.length);
const memoryHook = (text) => { must(text.startsWith(memoryHead + MEMORY_SENTINEL) && text.endsWith(memoryEnd), 'memory hook position'); return text.slice(memoryHead.length + MEMORY_SENTINEL.length, text.length - memoryEnd.length); };
const memoryRewrite = memoryHook(memoryText(true, false));
const memoryVerify = memoryHook(memoryText(false, true));
must(memoryText(true, true) === memoryHead + MEMORY_SENTINEL + memoryRewrite + memoryVerify + memoryEnd, 'memory hooks order');
// Submitted form answers: the transition block of the user request (server.ts formAnswerTransitionForCurrentPrompt).
const formTurn = (id) => srv.composeChatUserRequestForAgent('SENTINEL-MESSAGE', '[form answers — ' + id + ']\nSENTINEL-ANSWERS', {});
const [formHead, , , , formAnsweredLine, formDiscovery] = formTurn('discovery').split('\n');
const formGeneric = formTurn('SENTINELFORMID').split('\n')[5];
const formAnswered = formAnsweredLine.split('discovery').join('{{FORM_ID}}');
const formTranscript = '## Full conversation transcript';
for (const [id, last] of [['discovery', formDiscovery], ['SENTINELFORMID', formGeneric]]) {
  must(formTurn(id) === [formHead, '[form answers — ' + id + ']', 'SENTINEL-ANSWERS', '', formAnswered.split('{{FORM_ID}}').join(id), last].join('\n') + '\n\n' + formTranscript + '\n\nSENTINEL-MESSAGE', 'form transition pieces');
}
// The craft references a deck turn loads (after the custom instructions, before the tail).
const CRAFT_SENTINEL = 'SENTINEL-CRAFT-BODY';
const craftText = (sections) => insertion(system(undefined, '', { craftBody: ' ' + CRAFT_SENTINEL + '\n', craftSections: sections }), userAt, 'craft block');
const craftLabelled = craftText(['typography', 'color']);
const craftHead = craftLabelled.slice(0, craftLabelled.indexOf(' — typography, color'));
const craftIntro = craftLabelled.slice(craftHead.length + ' — typography, color'.length, craftLabelled.indexOf(CRAFT_SENTINEL));
must(craftLabelled === craftHead + ' — typography, color' + craftIntro + CRAFT_SENTINEL, 'craft block pieces');
must(craftText([]) === craftHead + craftIntro + CRAFT_SENTINEL, 'craft block without sections');
must(system(undefined, 'SENTINEL-USER-TEXT', { craftBody: CRAFT_SENTINEL, craftSections: [] }) === withUser.slice(0, withUser.indexOf('SENTINEL-USER-TEXT') + 'SENTINEL-USER-TEXT'.length) + craftHead + craftIntro + CRAFT_SENTINEL + base.slice(userAt), 'craft block after the custom instructions');
// OD-B18 (card 2b): the request a refused session was working on (renderResumeContinuationContext).
const continuationOne = srv.renderResumeContinuationContext('  SENTINEL-REQUEST\n ');
const continuationHead = continuationOne.slice(0, continuationOne.indexOf('SENTINEL-REQUEST'));
const continuationTail = continuationOne.slice(continuationHead.length + 'SENTINEL-REQUEST'.length);
must(srv.renderResumeContinuationContext(' \n\t') === null && srv.renderResumeContinuationContext(null) === null, 'continuation of nothing');
// The connected external MCP servers directive (per turn, in the client instructions).
const mcpOne = sys.renderConnectedExternalMcpDirective([{ id: 'SENTINEL-MCP', label: 'SENTINEL-MCP' }]);
const mcpLine = '- `SENTINEL-MCP`';
const mcpHead = mcpOne.slice(0, mcpOne.indexOf(mcpLine));
const mcpTail = mcpOne.slice(mcpHead.length + mcpLine.length);
must(sys.renderConnectedExternalMcpDirective([{ id: 'a', label: ' b ' }, { id: 'c' }]) === mcpHead + '- `a` (b)\n- `c`' + mcpTail, 'MCP directive pieces');
const assets = {
  about: 'OpenDesign daemon prompt text (Apache-2.0, see NOTICE), written by tools/parity/prompt-golden.mjs from the compiled daemon. Do not edit by hand.',
  systemHead: base.slice(0, localeAt),
  localeBlock: template(localeBlock, 'zh-CN', 'Simplified Chinese'),
  systemMiddle: base.slice(localeAt, userAt),
  userInstructionsHead: withUser.slice(userAt, withUser.indexOf('SENTINEL-USER-TEXT')),
  systemTail: base.slice(userAt, turnAt),
  systemEnd: base.slice(turnAt),
  platformBlock,
  deckBlock,
  mediaBlock,
  memoryHead,
  memoryRewrite,
  memoryVerify,
  memoryEnd,
  formSystemOverride: srv.FORM_ANSWERED_SYSTEM_OVERRIDE,
  formGenericOverride: srv.FORM_ANSWERED_GENERIC_OVERRIDE,
  formHead,
  formAnswered,
  formDiscovery,
  formGeneric,
  formTranscript,
  mcpHead,
  mcpTail,
  continuationHead,
  continuationTail,
  craftHead,
  craftIntro,
  runtimeTool: toolYes.map((line, i) => (i === tokenAt ? '{{TOKEN_LINE}}' : line)).join('\n'),
  tokenYes: toolYes[tokenAt],
  tokenNo: toolNo[tokenAt],
  hostDone: host.doneMarker,
  hostNext: ruleBefore + '{{LANGUAGE_RULE}}' + ruleAfter,
  nextRuleDefault: ruleDefault,
  nextRuleLocale: template(ruleZh, 'zh-CN', 'Simplified Chinese'),
  hostFocus: host.artifactFocus,
  workspaceIntro: hint.slice(0, snapshotAt),
  workspaceEmpty: emptyLine,
  echoGuard: ECHO_GUARD,
};
must(base === assets.systemHead + assets.systemMiddle + assets.systemTail + assets.systemEnd, 'system prompt pieces');

// ---- cases: the daemon's functions, glued as startChatRun glues them for a plain run ----
// server.ts FORM_ANSWERS_HEADER_RE and the legacy formOverride choice (startChatRun), not exported.
const FORM_ANSWERS_HEADER_RE = /^\s*\[form answers(?:\s*[\u2014\-:]\s*([^\]\r\n]+))?\]\s*(?:\r?\n|$)/i;
function formOverrideFor(currentPrompt) {
  const formAnswerMatch = FORM_ANSWERS_HEADER_RE.exec(typeof currentPrompt === 'string' ? currentPrompt : '');
  const formIdForOverride = formAnswerMatch
    ? ((formAnswerMatch[1] || 'form').trim().replace(/[^\w.-]/g, '') || 'form').toLowerCase()
    : null;
  return formIdForOverride === 'discovery' || formIdForOverride === 'task-type'
    ? srv.FORM_ANSWERED_SYSTEM_OVERRIDE
    : formIdForOverride !== null
      ? srv.FORM_ANSWERED_GENERIC_OVERRIDE
      : '';
}

/** OD-B19: `derived` is what startChatRun reads for the turn (see derive below); none for a plain turn. */
function compose(input, derived = {}) {
  const daemonSystemPrompt = system(input.locale, input.userInstructions, { ...(derived.signals ?? {}), memoryBody: derived.memoryBody, memoryHooks: derived.memoryHooks, craftBody: derived.craftBody, craftSections: derived.craftSections });
  const formOverride = formOverrideFor(input.currentPrompt);
  const mcpDirective = sys.renderConnectedExternalMcpDirective(derived.connectedMcp ?? []);
  const runtimeToolPrompt = srv.createAgentRuntimeToolPrompt(input.daemonUrl, input.toolToken ? { token: 'granted' } : null);
  // OD-B19 (A3): the body's systemPrompt (a project's design-system instructions), when sent.
  const systemPrompt = input.systemPrompt;
  const resuming = input.resume !== null;
  const stable = [daemonSystemPrompt, runtimeToolPrompt, systemPrompt].map((p) => (typeof p === 'string' ? p.trim() : '')).join(SEP);
  const currentStableHash = asr.hashStableInstructions(stable);
  const stored = resuming ? (input.resume.stored === 'same' ? currentStableHash : null) : null;
  const includeStable = asr.computeIncludeStable(resuming, stored, currentStableHash);
  const promptCache = pi.describeStablePromptCache({ isResuming: resuming, storedStablePromptHash: stored, currentStableHash, storedStableSections: null, currentStableSections: null });
  const hostProtocol = contracts.renderChatTurnHostProtocolInstructions(input.doneKey, 'ordinary', typeof input.locale === 'string' ? input.locale : undefined);
  const cwdHint = pi.formatDesignFilesWorkspaceHint(input.cwd, input.files, input.folders);
  // OD-B17 (card 4d): a later turn carries the task list an earlier turn last declared.
  // OD-B21 (card A4): the references kept (resolveSafeProjectAttachments, given here) and the comments as sent.
  const safeAttachments = input.attachments ?? [];
  const safeComments = pi.normalizeCommentAttachments(input.comments ?? []);
  const attachmentHint = pi.formatProjectAttachmentHint(safeAttachments);
  const commentHint = pi.renderCommentAttachmentHint(safeComments);
  const userRequestPrompt = srv.composeChatUserRequestForAgent(input.message, input.currentPrompt, { skipTranscript: resuming, ...(input.taskList ? { previousTurnTaskList: input.taskList } : {}), ...(input.continuation !== undefined ? { resumeContinuationOriginalRequest: input.continuation } : {}) });
  const { composedPrompt, clientInstructionPrompt } = pi.composeChatAgentTextPayload({
    formOverride,
    daemonSystemPrompt: includeStable ? daemonSystemPrompt : '',
    runtimeToolPrompt: includeStable ? runtimeToolPrompt : '',
    researchCommandContract: '',
    runContextPrompt: '',
    connectedExternalMcpReference: mcpDirective,
    browserUnavailableGuard: '',
    titleGenerationDirective: '',
    clientSystemPrompt: [hostProtocol.doneMarker, hostProtocol.nextSteps, hostProtocol.artifactFocus, includeStable ? systemPrompt : '']
      .map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean).join(SEP),
    cwdReference: cwdHint,
    linkedDirectoryReferences: '',
    echoGuard: ECHO_GUARD,
    requestOrStageText: userRequestPrompt,
    projectAttachmentReferences: attachmentHint,
    commentAttachmentReferences: commentHint,
    imageReferences: '',
    strategyInputStage: null,
  });
  const promptTelemetry = pt.buildPromptStackTelemetry({
    composedPrompt,
    sections: [
      { kind: 'formOverride', content: formOverride },
      { kind: 'daemonSystemPrompt', content: daemonSystemPrompt },
      { kind: 'runtimeToolPrompt', content: runtimeToolPrompt },
      { kind: 'researchCommandContract', content: '' },
      { kind: 'runContextPrompt', content: '' },
      { kind: 'browserUsePromptGuard', content: '' },
      { kind: 'clientSystemPrompt', content: clientInstructionPrompt },
      { kind: 'echoGuard', content: ECHO_GUARD },
      { kind: 'userRequest', content: userRequestPrompt },
      { kind: 'skillPrompt', content: '' },
      { kind: 'designSystemPrompt', content: '' },
      { kind: 'pluginStagePrompt', content: '' },
      { kind: 'cwdHint', content: cwdHint, metadata: input.cwd ? [input.cwd] : [] },
      { kind: 'linkedDirsHint', content: '', metadata: [] },
      { kind: 'attachments', content: attachmentHint, metadata: safeAttachments },
      { kind: 'commentAttachments', content: commentHint, metadata: safeComments },
      { kind: 'promptImagePaths', content: '', metadata: [] },
    ],
  });
  return { composedPrompt, promptTelemetry: JSON.stringify(promptTelemetry), promptCache: JSON.stringify(promptCache), stableHash: currentStableHash };
}

const big = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const fileSets = {
  none: { files: [], folders: [] },
  some: {
    folders: [{ name: 'assets', path: 'assets', kind: 'folder' }, { name: 'notes', path: 'notes' }],
    files: [
      { name: 'gate-log.html', path: 'gate-log.html', kind: 'html', size: 2048 },
      { name: 'logo.png', path: 'assets/logo.png', kind: 'image', size: 512 },
      { name: 'yard.csv', path: 'notes/yard.csv', type: 'text', size: 3 * 1024 * 1024 + 77 },
      { name: 'empty.md', path: 'empty.md', kind: 'text', size: 0 },
      { name: 'odd.bin', path: 'odd.bin', size: 1023.6 },
      { name: 'kb.txt', path: 'kb.txt', kind: 'text', size: 1536 },
    ],
  },
  many: {
    folders: big(45, (i) => ({ name: 'bay-' + i, path: 'yard/bay-' + i })),
    files: big(85, (i) => ({ name: 'crate-' + i + '.html', path: 'yard/crate-' + i + '.html', kind: 'html', size: i * 997 })),
  },
  one: { folders: [{ name: 'one', path: 'one' }], files: [{ name: 'a.md', path: 'one/a.md', kind: 'text', size: 1 }] },
};
const messages = [
  'Show the notes of the gate log [mock:md]',
  'Make a gate log page',
  'Draft the Meranti Yard gate log; mail ops@meranti-yard.example or 10.0.4.17, key sk-test-abcdefghijklmnopqrstuvwx, Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345==',
  'Cards 4111 1111 1111 1111 and 4111 1111 1111 1112, call (415) 555-0134 or +1 415.555.0199, ref 12345678901, ref2 1234567890123',
  'Paths: /Users/meranti/yard/log.txt, file:///tmp/x.html, file://localhost/etc/y C:\\yard\\log.txt, \\\\srv\\share\\a, "/var/folders/ab/c" (/opt/yard) /home/x',
  'x-api-key: abc123 and "api-key"="quoted value", X-Goog-Api-Key=zz ?key=zzz&api_key=yyy AKIAABCDEFGHIJKLMNOp gho_' + 'a'.repeat(36) + ' AIza' + 'b'.repeat(35) + ' AQ.' + 'c'.repeat(22) + ' nvapi-' + 'd'.repeat(22) + ' xoxb-1234567890-abc sk_live_' + 'e'.repeat(16) + ' eyJhbGciOi.eyJzdWIiOi.sig_part pk-lf-' + 'f'.repeat(16) + ' sk-lf-' + 'g'.repeat(20) + '--',
  '  Gate log — Tuesday ✓ 你好 émigré 🚢  ',
  'line one\r\nline two\n\n\tindented',
  'Bearer short and Bearer ' + 'h'.repeat(40) + '= done; Bearer\t' + 'k'.repeat(20) + '====',
  'sk-test-' + 'i'.repeat(30) + '- trailing, 255.255.255.255 and 999.1.1.1 and 1.2.3.4.5',
  'Call 415-555-0134x or 1415555013499 or (415)5550134',
];
const locales = [undefined, 'en', ' En ', 'zh-CN', 'zh-TW', 'fr', ' de-DE ', '', 'pt-BR', null];
const userTexts = ['', '  Use the Meranti Yard tone.\n\nShort sentences.  ', '   '];
const cwds = ['/var/folders/xx/T/spk-odb9-abcdef/data/od/projects/meranti-gate', '/Users/meranti/od/projects/gate log'];
const cases = [];
let n = 0;
for (const [i, message] of messages.entries()) {
  for (const locale of [locales[i % locales.length], locales[(i + 3) % locales.length]]) {
    n += 1;
    const input = {
      locale: locale ?? null,
      userInstructions: userTexts[n % userTexts.length],
      daemonUrl: n % 2 ? 'http://127.0.0.1:61535' : 'http://127.0.0.1:9422',
      toolToken: n % 3 !== 0,
      doneKey: (n.toString(16) + 'bcae58e337436a2d').slice(0, 16),
      cwd: cwds[n % 2],
      ...fileSets[Object.keys(fileSets)[n % 4]],
      message,
      currentPrompt: n % 5 === 0 ? message + ' (current)' : message,
      resume: n % 7 === 0 ? { stored: 'same' } : n % 11 === 0 ? { stored: 'missing' } : null,
    };
    cases.push({ name: 'case ' + n, input, ...compose(input) });
  }
}
// The run-start golden's own turn, as a fixed point.
for (const locale of locales) {
  const input = { locale: locale ?? null, userInstructions: '', daemonUrl: 'http://127.0.0.1:61535', toolToken: true, doneKey: 'bcae58e337436a2d', cwd: cwds[0], files: [], folders: [], message: 'Make a gate log page', currentPrompt: 'Make a gate log page', resume: null };
  cases.push({ name: 'locale ' + JSON.stringify(locale), input, ...compose(input) });
}
// OD-B17 (card 4d): turns whose conversation declared a task list earlier (the whole snapshot recalled).
const taskLists = [
  [{ content: 'Draw the gate log table', status: 'completed' }, { content: 'Add the crane filter', status: 'in_progress' }, { content: 'Check the page on a phone', status: 'pending' }],
  [{ content: 'Draw the gate log table', status: 'completed' }, { content: 'Add the crane filter', status: 'completed' }],
  [{ content: '  Gate log — Tuesday ✓ 你好 🚢  ', status: 'blocked' }, { content: 'line one\nline two', status: ' ' }],
  [],
];
for (const [i, taskList] of taskLists.entries()) {
  for (const resume of [null, { stored: 'same' }]) {
    const message = i === 2 ? '' : 'Carry on with the gate log';
    const input = { locale: i === 2 ? 'zh-CN' : null, userInstructions: '', daemonUrl: 'http://127.0.0.1:61535', toolToken: true, doneKey: 'bcae58e337436a2d', cwd: cwds[0], files: [], folders: [], message, currentPrompt: message, resume, taskList };
    cases.push({ name: 'task list ' + i + (resume ? ' resumed' : ''), input, ...compose(input) });
  }
}

// ---- OD-B21 (card A4): turns with Spekin's references (attachments) and comments (Edit element) ----
// Comments as Spekin's frame edit sends them (apps/web/src/data/frame-edit.ts), and the shapes the
// daemon's normaliser folds (no id, no order, blank fields, long text cut, a computed style, a query).
const meranti = (over = {}) => ({ id: 'c-1', order: 1, filePath: 'gate-log.html', elementId: 'crane-table', selector: 'main > table.crane', label: 'Crane table', comment: 'Make the crane column wider', currentText: 'Crane  Bay\n Shift', pagePosition: { x: 12.4, y: 80.5, width: 640, height: 220.49 }, htmlHint: '<table class="crane">', ...over });
const referenceTurns = [
  { name: 'one image reference', attachments: ['references/gate-photo.png'] },
  { name: 'references in order', attachments: ['references/gate-photo.png', 'notes/yard plan.pdf', 'a.md'] },
  { name: 'one comment', comments: [meranti()] },
  { name: 'comments sorted, defaults', comments: [meranti({ id: '', order: 3, label: '', currentText: '', htmlHint: '' }), meranti({ id: 'c-2', order: 1.5, comment: '', intent: '  widen\tthe   bay column  ' }), { filePath: 'x.html', elementId: 'no-selector' }, 'skip me', null] },
  { name: 'comment long text and style', comments: [meranti({ currentText: 'Bay '.repeat(80), htmlHint: '<td data-crane="'.repeat(20), style: { color: ' #123 ', fontSize: '14px', bogus: 'x', paddingTop: ' ', borderRadius: 'r'.repeat(130) } })] },
  { name: 'comment as a query', comments: [meranti({ commentContext: 'query', source: 'board-batch', order: -4 })] },
  { name: 'references and a comment', attachments: ['references/gate-photo.png'], comments: [meranti()], resume: { stored: 'same' } },
];
for (const t of referenceTurns) {
  const message = 'Change the crane table in gate-log.html: make it wider';
  const input = { locale: null, userInstructions: '', daemonUrl: 'http://127.0.0.1:61535', toolToken: true, doneKey: 'bcae58e337436a2d', cwd: cwds[0], ...fileSets.some, message, currentPrompt: message, resume: t.resume ?? null, ...(t.attachments ? { attachments: t.attachments } : {}), ...(t.comments ? { comments: t.comments } : {}) };
  cases.push({ name: 'references: ' + t.name, input, ...compose(input) });
}

// ---- OD-B19 (card 3c): turns whose prompt reads what startChatRun derives for them ----
// The derivation is the daemon's own functions, as startChatRun calls them: the conversation's latched
// intent signals (server.ts: extractUserAuthoredSignalText, the detectors, db.ts
// latchConversationIntentSignals), the personal memory (composeDaemonSystemPrompt: composeMemoryBody,
// readMemoryConfig) and the connected external MCP servers (readMcpConfig,
// resolveExternalMcpServersForRun, readAllTokens, isTokenExpired; an expired token with a refresh token
// would be refreshed over the network, so that turn is recorded as refused). `data` is what the
// turn's data directory holds (paths under it, whole-second mtimes); `signals` is the stored
// `conversations.intent_signals_json` (`noRow`: the conversation has no row).
const CONVERSATION = 'meranti-chat';
// OD-B19 (A3): a project's accepted design-system instructions, the body's systemPrompt.
const designSystemInstructions = '## Design system — Meranti Yard\n\nUse the yard palette: steel #3a4a5c, signal orange #f26b1d.\nKeep labels under 20 characters.';
// OD's own craft files a plain turn can ask for (the golden carries them; vendor is a submodule).
const odCraft = ['typography.md'].map((name) => ({ name, content: readFileSync(resolve(root, 'vendor/open-design/craft', name), 'utf8') }));
function latchDb(signals) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, intent_signals_json)');
  if (!signals.noRow) db.prepare('INSERT INTO conversations (id, intent_signals_json) VALUES (?, ?)').run(CONVERSATION, signals.stored);
  // better-sqlite3's transaction(fn).immediate(), which db.ts uses.
  db.transaction = (fn) => ({ immediate: () => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } });
  return db;
}
async function derive(input) {
  const derived = {};
  const record = {};
  if (input.signals) {
    const texts = [sys.extractUserAuthoredSignalText(input.message), sys.extractUserAuthoredSignalText(input.currentPrompt)];
    const fresh = {
      deck: sys.detectDeckIntentSignal(...texts),
      media: sys.detectMediaIntentSignal(...texts),
      platform: sys.detectPlatformIntentSignal(...texts),
      devicePlatform: contracts.detectOdNextDevicePlatformFromText(...texts),
    };
    const db = latchDb(input.signals);
    const latched = daemonDb.latchConversationIntentSignals(db, CONVERSATION, fresh);
    const row = db.prepare('SELECT intent_signals_json AS j FROM conversations WHERE id = ?').get(CONVERSATION);
    db.close();
    derived.signals = latched;
    Object.assign(record, { userTexts: texts, fresh, signals: latched, storedAfter: row ? row.j : null });
  }
  if (!input.data) return { derived, record };
  const dir = mkdtempSync(join(tmpdir(), 'spk-odb19-golden-'));
  try {
    for (const f of input.data) {
      const path = join(dir, f.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, f.content);
      if (f.mtimeMs) utimesSync(path, f.mtimeMs / 1000, f.mtimeMs / 1000);
    }
    let memoryBody = '';
    try { memoryBody = await memory.composeMemoryBody(dir); } catch {}
    const cfg = await memory.readMemoryConfig(dir);
    // The craft references (composeDaemonSystemPrompt: resolveCraftRequirements for a plain project,
    // loadCraftSections from CRAFT_DIR, here the turn's own craft/ holding OD's files or the case's).
    const craftDir = join(dir, 'craft');
    mkdirSync(craftDir, { recursive: true });
    for (const f of input.craft ?? odCraft) writeFileSync(join(craftDir, f.name), f.content);
    const requested = craft.resolveCraftRequirements({ isWebCloneRun: false, metadataKind: input.metadata?.kind, skillModes: new Set(), freeformDeckSignal: derived.signals?.deck === true, skillRequires: [], designSystemApplies: [], designSystemExemptions: [] });
    if (requested.length > 0) {
      const loaded = await craft.loadCraftSections(craftDir, requested);
      if (loaded.body) {
        derived.craftBody = loaded.body;
        derived.craftSections = loaded.sections;
      }
    }
    record.craft = { requested, body: derived.craftBody ?? null, sections: derived.craftSections ?? null };
    derived.memoryBody = memoryBody;
    derived.memoryHooks = { profile: cfg.profileEnabled, rewrite: cfg.rewriteEnabled, verify: cfg.verifyEnabled };
    Object.assign(record, { memoryBody, memoryConfig: { enabled: cfg.enabled, chatExtractionEnabled: cfg.chatExtractionEnabled, ...derived.memoryHooks } });
    let config = { servers: [] };
    try { config = await mcpConfig.readMcpConfig(dir); } catch {}
    const { enabledServers, persistedTokenServerIds } = toolBundle.resolveExternalMcpServersForRun({ persistedServers: config.servers, runScopedServers: [], sandboxMode: false });
    const tokens = {};
    let refresh = false;
    if (persistedTokenServerIds.size > 0) {
      try {
        for (const [id, tok] of Object.entries(await mcpTokens.readAllTokens(dir))) {
          if (!persistedTokenServerIds.has(id)) continue;
          const expired = mcpTokens.isTokenExpired(tok, input.nowMs);
          if (expired && tok.refreshToken) refresh = true;
          if (!expired) tokens[id] = tok.accessToken;
        }
      } catch {}
    }
    const server = (s) => ({ id: s.id, label: s.label ?? null });
    record.mcp = refresh
      ? { refused: true }
      : { enabled: enabledServers.map(server), connected: enabledServers.filter((s) => typeof tokens[s.id] === 'string').map(server) };
    if (!refresh) derived.connectedMcp = record.mcp.connected.map((s) => (s.label === null ? { id: s.id } : s));
    // OD-B19: the project `.mcp.json` claude gets (server.ts 14146-14183): this text, or unlinked when null.
    if (!refresh) {
      const claude = mcpConfig.buildClaudeMcpJson(enabledServers, tokens);
      record.mcpJson = claude ? JSON.stringify(claude, null, 2) : null;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { derived, record };
}

const NOW = 1_800_000_000_000;
const T0 = 1_790_000_000_000;
const md = (name, front, body, k) => ({ path: 'memory/' + name, content: (front === null ? '' : '---\n' + front + '\n---\n\n') + body, mtimeMs: T0 + k * 1000 });
const memoryIndex = (lines) => ({ path: 'memory/MEMORY.md', content: '# Memory\n\nThe yard facts.\n\n' + lines.join('\n') + '\n', mtimeMs: T0 });
const memorySets = {
  rich: [
    memoryIndex([
      '- [Work profile](user_profile.md) — who I am',
      '- [Gate tone](feedback_gate_tone.md) — calm copy',
      '- [Crane names](project_crane_names.md)',
      '- [Yard map](reference_yard_map.md) — the map',
      '- [Short labels](rule_short_labels.md) — labels under 20 chars',
      '- [Odd type](user_odd_type.md)',
      '- [Empty](user_empty.md)',
      '- [Plain](user_plain.md)',
      '- [Newer](user_newer.md)',
      '- [Nested](notes/x.md)',
      '- [Upper](User_Bad.md)',
      '* [Star](user_star.md)',
      '- [Not md](user_not.txt)',
      '  - [Indented](feedback_indented.md) — indented bullet',
      '- [Trailing](feedback_trailing.md)   ',
      '- [Index](MEMORY.md)',
    ]),
    md('user_profile.md', 'name: Work profile\ndescription: who I am\ntype: profile\nsource: manual', '- Role: Gate supervisor at Meranti Yard   \n\n  - Shift: nights\n', 1),
    md('feedback_gate_tone.md', '# tone notes\nname: Gate: tone\ndescription: "calm copy"\ntype: feedback\nsource: chat\nnot a key line', 'Keep copy calm.\r\nNo exclamation marks.\r\n', 2),
    md('feedback_indented.md', "name: 'Indented'\ndescription: true\ntype: feedback", '\n\n   Short sentences only.', 9),
    md('feedback_trailing.md', 'name: Trailing\ntype: feedback', 'Not linked.', 3),
    md('project_crane_names.md', 'name: "Crane names"\ntype: project', 'Cranes are C1 to C4.', 4),
    { ...md('reference_yard_map.md', 'name: Yard map\ndescription: the map\ntype: reference', 'Bays A to F, gate on the east side.', 5), content: '\ufeff---\r\nname: Yard map\r\ndescription: the map\r\ntype: reference\r\n---\r\nBays A to F, gate on the east side.' },
    md('rule_short_labels.md', 'name: Short labels\ndescription: labels under 20 chars\ntype: rule', 'Assertion: labels stay short\nCheck: count the characters of every label', 6),
    md('user_odd_type.md', 'name: Odd type\ntype: banana\ndescription: 42', 'An odd fact.', 7),
    md('user_empty.md', 'name: Empty\ntype: user', '   \n', 8),
    md('user_plain.md', null, 'Just a plain fact about the yard.', 7),
    md('user_newer.md', 'name: Newer\ndescription: written last\ntype: user\nsource: manual', 'The newest fact.', 12),
    md('user_star.md', 'name: Star\ntype: user', 'Not linked.', 10),
    md('user_unlinked.md', 'name: Unlinked\ntype: user', 'Not linked.', 11),
    md('User_Bad.md', 'name: Upper\ntype: user', 'Not an id.', 11),
    { path: 'memory/notes.txt', content: 'not a memory', mtimeMs: T0 },
  ],
  small: [
    memoryIndex(['- [Work profile](user_profile.md)', '- [Gate tone](feedback_gate_tone.md) — calm copy']),
    md('user_profile.md', 'name: Work profile\ntype: profile', '- Role: Gate supervisor', 1),
    md('feedback_gate_tone.md', 'name: Gate tone\ndescription: calm copy\ntype: feedback', 'Keep copy calm.', 2),
  ],
  unlinked: [memoryIndex(['Nothing linked yet.']), md('user_fact.md', 'name: Fact\ntype: user', 'A fact.', 1)],
  noIndex: [md('user_fact.md', 'name: Fact\ntype: user', 'A fact.', 1)],
};
const memoryConfig = (json) => ({ path: 'memory/.config.json', content: json, mtimeMs: T0 });
const mcpServers = { path: 'mcp-config.json', content: JSON.stringify({ servers: [
  { id: 'meranti-gate', transport: 'http', url: 'https://mcp.meranti-yard.example/mcp', label: '  Meranti Gate  ' },
  { id: 'yard-local', transport: 'sse', url: 'http://127.0.0.1:7011/sse' },
  { id: 'yard-files', command: 'node', args: ['yard.js'], label: 'Yard files' },
  { id: 'yard-off', transport: 'http', url: 'https://off.meranti-yard.example/', enabled: false },
  { id: 'meranti-gate', transport: 'http', url: 'https://dupe.meranti-yard.example/' },
  { id: '-bad', transport: 'http', url: 'https://bad.meranti-yard.example/' },
  { id: 'yard-ftp', transport: 'http', url: 'ftp://files.meranti-yard.example/' },
  { id: 'yard-nourl', transport: 'http', url: 'not a url' },
  { id: 'yard-same', transport: 'http', url: 'https://same.meranti-yard.example/', label: 'yard-same' },
  { id: 'yard-soon', transport: 'http', url: 'https://soon.meranti-yard.example/' },
  { id: 'yard-edge', transport: 'http', url: 'https://edge.meranti-yard.example/' },
  { id: 'yard-expired', transport: 'http', url: 'https://exp.meranti-yard.example/' },
  { id: ' Yard-Caps ', transport: 'http', url: 'HTTPS://caps.meranti-yard.example:8443/a?b=c', label: '   ' },
  { id: 'yard-blank', transport: 'stdio', command: '  ' },
  'not a server',
] }) };
const mcpTokenFile = (servers) => ({ path: 'mcp-tokens.json', content: JSON.stringify({ servers }) });
const goodTokens = mcpTokenFile({
  'meranti-gate': { accessToken: 'meranti-access-1', tokenType: 'Bearer', savedAt: 1 },
  'yard-files': { accessToken: ' meranti-access-2 ' },
  'yard-off': { accessToken: 'meranti-access-3' },
  'yard-same': { accessToken: 'meranti-access-4', expiresAt: NOW + 3_600_000 },
  'yard-soon': { accessToken: 'meranti-access-5', expiresAt: NOW + 20_000 },
  'yard-edge': { accessToken: 'meranti-access-6', expiresAt: NOW + 30_000 },
  'yard-expired': { accessToken: 'meranti-access-7', expiresAt: NOW - 1000 },
  'Yard-Caps': { accessToken: 'meranti-access-8' },
  'yard-local': { accessToken: '   ' },
  unknown: { accessToken: 'meranti-access-9' },
});
const allSignals = '{"deck":true,"media":true,"platform":true,"devicePlatform":"ios"}';
const turn = (over) => ({ locale: null, userInstructions: '', daemonUrl: 'http://127.0.0.1:61535', toolToken: true, doneKey: 'bcae58e337436a2d', cwd: cwds[0], files: [], folders: [], message: 'Make a gate log page', currentPrompt: 'Make a gate log page', resume: null, nowMs: NOW, signals: { stored: null }, data: [], ...over });
const said = (message, over = {}) => turn({ message, currentPrompt: message, ...over });
const derivedTurns = [
  ['deck turn', said('Make a pitch deck for the Meranti Yard gate crew')],
  ['media turn', said('Add a logo image to the gate log page')],
  ['deck turn, no craft file', said('Make a pitch deck for the gate crew', { craft: [] })],
  ['deck turn, blank craft file', said('Make a pitch deck for the gate crew', { craft: [{ name: 'typography.md', content: ' \n\t ' }] })],
  ['deck turn, own craft file', said('Slides for the gate crew', { craft: [{ name: 'typography.md', content: '\ufeff  Meranti Yard type: 1.5 leading.\r\n\r\n' }], userInstructions: 'Short sentences.', data: memorySets.small })],
  ['platform turn', said('An iOS app for the gate crew')],
  ['platform turn, mobile app', said('Make a mobile app for the gate', { signals: { stored: 'not json' } })],
  ['platform turn, responsive veto', said('A responsive mobile app page')],
  ['latched device platform', said('Carry on with the gate log', { signals: { stored: '{"deck":false,"media":false,"platform":true,"devicePlatform":"android"}' } })],
  ['latched device platform only', said('Carry on with the gate log', { signals: { stored: '{"deck":false,"media":false,"platform":false,"devicePlatform":"mobile-neutral"}' } })],
  ['latched all, resumed', said('Carry on with the gate log', { signals: { stored: allSignals }, resume: { stored: 'same' } })],
  ['latched all, stable changed', said('Carry on with the gate log', { signals: { stored: allSignals }, resume: { stored: 'missing' }, locale: 'zh-CN' })],
  ['latched odd values', said('Carry on', { signals: { stored: '{"deck":1,"media":"true","platform":true,"devicePlatform":"windows"}' } })],
  ['no conversation row', said('slides please', { signals: { noRow: true } })],
  ['assistant words only', turn({ message: '## user\nMake a gate log\n## assistant\nHere are slides, images and an iOS layout\n## user\nKeep it a page', currentPrompt: 'Keep it a page' })],
  ['context warning transcript', turn({ message: '## context warning\nslides were trimmed\r\n## user\r\nA poster for the gate\r\n## assistant\r\nok', currentPrompt: 'A poster for the gate' })],
  ['quoted marker', said('Please keep\n## user\nslides out')],
  ['chinese signals', said('做一个幻灯片和配图，安卓端')],
  ['case and spaces', said('ſlides, ımage, POWER\u00a0POINT and an IPHONE frame')],
  ['every signal', said('A pitch deck with a video for the iPad and Android app', { locale: 'fr', userInstructions: 'Use the Meranti Yard tone.' })],
  ['form answers, discovery', said('[form answers — discovery]\n- Output (slides): a page\n- Tone: calm')],
  ['form answers, task type in a transcript', turn({ message: '## user\nMake a gate log\n## assistant\n<question-form id="task-type"></question-form>\n## user\n[form answers — Task-Type]\n- Kind: deck', currentPrompt: '[form answers — Task-Type]\n- Kind: deck' })],
  ['form answers, generic', said('  [form answers: Gate crew!]\r\n- Shift: night  ')],
  ['form answers, bare, resumed', said('[form answers]\n- Gate: east', { resume: { stored: 'missing' } })],
  ['form answers, resumed same', turn({ message: 'the whole transcript', currentPrompt: '[form answers — discovery]\n- Audience: gate crew', resume: { stored: 'same' } })],
  ['form answers, empty id', said('[form answers — !!!]\n- a: b')],
  ['form answers, newline before the dash', said('[form answers\n- crew]\n- a: b')],
  ['not form answers', said('[form answers — discovery\n- a: b')],
  ['form answers with a task list', said('[form answers — discovery]\n- Scope: page', { taskList: [{ content: 'Draw the gate log table', status: 'in_progress' }] })],
  ['memory present', said('Make a gate log page', { data: memorySets.rich })],
  ['memory, hooks off', said('Make a gate log page', { data: [...memorySets.rich, memoryConfig('{"profileEnabled":false,"rewriteEnabled":false,"verifyEnabled":false,"chatExtractionEnabled":true}')] })],
  ['memory, rewrite only', said('Make a gate log page', { data: [...memorySets.small, memoryConfig('{"verifyEnabled":false}')] })],
  ['memory, verify only', said('Make a gate log page', { data: [...memorySets.small, memoryConfig('{"rewriteEnabled":false,"chatExtractionEnabled":"yes"}')] })],
  ['memory disabled', said('Make a gate log page', { data: [...memorySets.small, memoryConfig('{"enabled":false}')] })],
  ['memory config corrupt', said('Make a gate log page', { data: [...memorySets.small, memoryConfig('{')] })],
  ['memory config null', said('Make a gate log page', { data: [...memorySets.small, memoryConfig('null')] })],
  ['memory unlinked', said('Make a gate log page', { data: memorySets.unlinked })],
  ['memory without index', said('Make a gate log page', { data: memorySets.noIndex })],
  ['memory, resumed same', said('Carry on with the gate log', { data: memorySets.small, resume: { stored: 'same' } })],
  ['MCP servers present', said('Make a gate log page', { data: [mcpServers, goodTokens] })],
  ['MCP servers, no tokens', said('Make a gate log page', { data: [mcpServers] })],
  ['MCP config corrupt', said('Make a gate log page', { data: [{ path: 'mcp-config.json', content: '{"servers": [' }, goodTokens] })],
  ['MCP tokens corrupt', said('Make a gate log page', { data: [mcpServers, { path: 'mcp-tokens.json', content: 'nope' }] })],
  ['MCP, resumed same', said('Carry on with the gate log', { data: [mcpServers, goodTokens], resume: { stored: 'same' } })],
  ['design-system instructions', said('Make a gate log page', { systemPrompt: designSystemInstructions })],
  ['design-system instructions, padded', said('Make a gate log page', { systemPrompt: '  ' + designSystemInstructions + '\n\n', locale: 'zh-CN' })],
  ['design-system instructions, blank', said('Make a gate log page', { systemPrompt: '  ' })],
  ['design-system instructions, empty', said('Make a gate log page', { systemPrompt: '' })],
  ['design-system instructions, resumed same', said('Carry on with the gate log', { systemPrompt: designSystemInstructions, resume: { stored: 'same' } })],
  ['design-system instructions, resumed missing', said('Carry on with the gate log', { systemPrompt: designSystemInstructions, resume: { stored: 'missing' } })],
  ['design-system instructions on a deck turn', said('Make a pitch deck for the gate crew', { systemPrompt: designSystemInstructions, data: [mcpServers, goodTokens] })],
  ['continuation', said('Continue', { continuation: 'Make the Meranti Yard gate log page' })],
  ['continuation, resumed', turn({ message: 'the whole transcript', currentPrompt: 'continue', continuation: '  Make the gate log page\r\nwith a crane filter  ', resume: { stored: 'missing' } })],
  ['continuation, resumed same', turn({ message: 'the whole transcript', currentPrompt: 'continue', continuation: 'Make the gate log page', resume: { stored: 'same' } })],
  ['continuation with a task list', said('Continue', { continuation: 'Make the gate log page', taskList: [{ content: 'Draw the gate log table', status: 'completed' }, { content: 'Add the crane filter', status: 'pending' }] })],
  ['continuation with a task list, resumed', said('Continue', { continuation: 'Make the gate log page', resume: { stored: 'missing' }, taskList: [{ content: 'Add the crane filter', status: 'in_progress' }] })],
  ['continuation of form answers', said('[form answers — discovery]\n- Scope: page', { continuation: '[form answers — discovery]\n- Scope: page' })],
  ['continuation, blank', said('Continue', { continuation: ' \n ' })],
  ['continuation, null', said('Continue', { continuation: null })],
  ['everything', turn({
    locale: 'fr', userInstructions: '  Use the Meranti Yard tone.  ', toolToken: false,
    message: '## user\nA pitch deck with images\n## assistant\n<question-form id="discovery"></question-form>\n## user\n[form answers — discovery]\n- Platform: iOS app',
    currentPrompt: '[form answers — discovery]\n- Platform: iOS app',
    data: [...memorySets.rich, mcpServers, goodTokens], taskList: [{ content: 'Draw the deck', status: 'pending' }],
    ...fileSets.some,
  })],
  ['everything, resumed', turn({
    locale: 'zh-CN', userInstructions: 'Short sentences.', resume: { stored: 'same' },
    message: 'Carry on', currentPrompt: '[form answers: crew]\n- Shift: night',
    signals: { stored: allSignals }, data: [...memorySets.small, mcpServers, goodTokens],
    continuation: 'Make the gate log page', taskList: [{ content: 'Draw the deck', status: 'pending' }],
  })],
];
const derivations = [];
for (const [name, input] of derivedTurns) {
  const { derived, record } = await derive(input);
  if (record.mcp?.refused) throw new Error('prompt-golden: ' + name + ' needs a token refresh');
  cases.push({ name, input, derived: record, ...compose(input, derived) });
}
// A turn the daemon would refresh an expired MCP token for (over the network): derivation only.
for (const [name, input] of [
  ['MCP token to refresh', said('Make a gate log page', { data: [mcpServers, mcpTokenFile({ 'meranti-gate': { accessToken: 'meranti-access-1', refreshToken: 'meranti-refresh-1', expiresAt: NOW - 1 } })] })],
  ['MCP token to refresh, server disabled', said('Make a gate log page', { data: [mcpServers, mcpTokenFile({ 'yard-off': { accessToken: 'meranti-access-1', refreshToken: 'meranti-refresh-1', expiresAt: NOW - 1 } })] })],
]) {
  derivations.push({ name, input, derived: (await derive(input)).record });
}
// OD-B19: craft.ts alone: which sections a run asks for, and what loading them gives.
const craftResolves = [
  {},
  { freeformDeckSignal: true },
  { freeformDeckSignal: true, metadataKind: 'other' },
  { freeformDeckSignal: true, metadataKind: 'prototype' },
  { metadataKind: 'deck' },
  { skillModes: [' Deck '] },
  { skillModes: ['prototype'], freeformDeckSignal: true },
  { isWebCloneRun: true, metadataKind: 'deck', skillRequires: ['color'] },
  { skillRequires: ['Color', ' color', 'bad slug', 'TYPOGRAPHY', '-x', 7], designSystemApplies: ['laws-of-ux', 'color'], designSystemExemptions: ['COLOR'], freeformDeckSignal: true },
].map((input) => ({ input, requested: craft.resolveCraftRequirements({ ...input, ...(input.skillModes ? { skillModes: new Set(input.skillModes) } : {}) }) }));
const craftLoads = [];
for (const [requested, files] of [
  [['typography'], [{ name: 'typography.md', content: '  Type.\n' }]],
  [['Typography', ' color ', 'typography', 'bad slug', 'missing', 5, 'empty', 'dir', '\u212Aerning'], [{ name: 'typography.md', content: 'T' }, { name: 'color.md', content: '\r\nC é 🚢\r\n' }, { name: 'empty.md', content: '  ' }, { name: 'dir.md/x', content: 'not a file' }, { name: 'kerning.md', content: 'K' }]],
  [[], [{ name: 'typography.md', content: 'T' }]],
]) {
  const dir = mkdtempSync(join(tmpdir(), 'spk-odb19-craft-'));
  try {
    for (const f of files) { mkdirSync(dirname(join(dir, f.name)), { recursive: true }); writeFileSync(join(dir, f.name), f.content); }
    craftLoads.push({ requested, files, loaded: await craft.loadCraftSections(dir, requested) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// OD-B19: the project `.mcp.json` for claude (mcp-config.ts buildClaudeMcpJson, mergeAuthHeader,
// effectiveMcpAuthMode), derivation only.
const mcpFile = (servers) => ({ path: 'mcp-config.json', content: JSON.stringify({ servers }) });
const claudeSets = [
  ['stdio servers', [
    { id: 'yard-files', command: '  node  ', args: ['yard.js', 3, '--crane', ''], env: { YARD: 'meranti', BLANK: '  ', '  ': 'x', __proto__: 'p', NUM: 5, 10: 'ten', 2: 'two', QUOTE: 'say "hi"\n\ttab \u0001 🚢 \\ end' } },
    { id: 'yard-bare', transport: 'stdio', command: 'yard-mcp', args: [], env: {} },
    { id: 'yard-noargs', command: 'yard-mcp', args: 'not a list', env: ['not', 'a', 'map'] },
  ], {}],
  ['remote servers with headers', [
    { id: 'meranti-gate', transport: 'http', url: 'https://mcp.meranti-yard.example/mcp', headers: { 'X-Yard': 'east', 'X-Blank': ' ' } },
    { id: 'yard-sse', transport: 'sse', url: 'https://sse.meranti-yard.example/stream?shift=night#top', headers: { 'X-Crane': 'C1' } },
    { id: 'yard-local', transport: 'http', url: 'http://127.0.0.1:7011/mcp', headers: { 'X-Local': '1' } },
  ], { 'meranti-gate': { accessToken: 'meranti-access-1' }, 'yard-sse': { accessToken: 'meranti-access-2' }, 'yard-local': { accessToken: 'meranti-access-3' } }],
  ['oauth tokens merged', [
    { id: 'yard-plain', transport: 'http', url: 'https://plain.meranti-yard.example/' },
    { id: 'yard-blank-auth', transport: 'http', url: 'https://blank.meranti-yard.example/', headers: { Authorization: '   ', 'X-After': 'a' } },
    { id: 'yard-pinned', transport: 'sse', url: 'https://pinned.meranti-yard.example/', headers: { Authorization: 'Bearer meranti-user-pinned' } },
    { id: 'yard-pinned-lower', transport: 'http', url: 'https://lower.meranti-yard.example/', headers: { authorization: 'Token meranti-user', 'X-B': 'b' } },
    { id: 'yard-none', transport: 'http', url: 'https://none.meranti-yard.example/', authMode: 'none' },
    { id: 'yard-loop-oauth', transport: 'http', url: 'http://localhost:7012/', authMode: 'oauth' },
    { id: 'yard-bad-mode', transport: 'http', url: 'https://mode.meranti-yard.example/', authMode: 'bearer' },
    { id: 'yard-no-token', transport: 'http', url: 'https://notoken.meranti-yard.example/' },
    { id: 'yard-stdio-token', command: 'yard-mcp' },
    { id: 'yard-expired', transport: 'http', url: 'https://expired.meranti-yard.example/' },
  ], {
    'yard-plain': { accessToken: ' meranti-access-1 ' }, 'yard-blank-auth': { accessToken: 'meranti-access-2' }, 'yard-pinned': { accessToken: 'meranti-access-3' },
    'yard-pinned-lower': { accessToken: 'meranti-access-4' }, 'yard-none': { accessToken: 'meranti-access-5' }, 'yard-loop-oauth': { accessToken: 'meranti-access-6' },
    'yard-bad-mode': { accessToken: 'meranti-access-7' }, 'yard-stdio-token': { accessToken: 'meranti-access-8' }, 'yard-expired': { accessToken: 'meranti-access-9', expiresAt: NOW - 1 },
  }],
  ['URLs as the daemon writes them', [
    { id: 'yard-case', transport: 'http', url: 'HTTPS://Caps.Meranti-Yard.example' },
    { id: 'yard-port80', transport: 'http', url: 'http://port.meranti-yard.example:80/a/b' },
    { id: 'yard-port443', transport: 'sse', url: 'https://port.meranti-yard.example:0443/p?q=1#f' },
    { id: 'yard-port', transport: 'http', url: 'https://port.meranti-yard.example:08443/Mixed/Case?A=B&c=%41#Frag' },
    { id: 'yard-empty-query', transport: 'http', url: 'https://q.meranti-yard.example?#' },
    { id: 'yard-ip', transport: 'http', url: 'http://10.0.4.17:9000' },
  ], {}],
  ['disabled servers only', [
    { id: 'yard-off', transport: 'http', url: 'https://off.meranti-yard.example/', enabled: false },
    { id: 'yard-off-stdio', command: 'yard-mcp', enabled: false },
  ], {}],
  ['numeric ids and duplicates', [
    { id: 'zeta', command: 'z' },
    { id: '42', command: 'forty-two' },
    { id: '7', transport: 'http', url: 'https://seven.meranti-yard.example/' },
    { id: 'zeta', command: 'dupe' },
    { id: 'alpha', command: 'a', enabled: false },
    { id: 'Alpha', command: 'A' },
  ], { 7: { accessToken: 'meranti-access-7' } }],
  ['no servers', [], {}],
];
for (const [name, servers, tokens] of claudeSets) {
  const input = said('Make a gate log page', { data: [mcpFile(servers), mcpTokenFile(tokens)] });
  derivations.push({ name: 'claude .mcp.json: ' + name, input, derived: (await derive(input)).record });
}
// The recall pieces alone: the latest TodoWrite input of a message's persisted events, the plan it
// recalls and the block it renders (contracts/prompts/todo-recall.ts).
const todoEvents = [
  [],
  [{ kind: 'text', text: 'hi' }],
  [{ kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending', activeForm: 'Doing B' }] } }],
  [{ kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Old', status: 'pending' }] } }, { kind: 'tool_use', id: 't2', name: 'todo_write', input: { todos: [{ content: 'New', status: 'in_progress' }] } }],
  [{ kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Kept', status: 'pending' }] } }, { kind: 'tool_use', id: 't2', name: 'TodoWrite' }],
  [{ kind: 'tool_use', id: 't1', name: 'update_plan', input: { plan: [{ step: 'Step one', status: 'completed' }, { step: 'Step two' }] } }],
  [{ kind: 'tool_use', name: 'mcp__yard__todo_write', input: { todos: [{ description: 'D' }, { label: 'L', completed: true }, { text: 'T', status: '' }, { content: '   ', step: 'S' }, { content: 5 }, 'plain', null, ['x']] } }],
  [{ kind: 'tool_use', name: 'WRITE_TODOS', input: { todos: 'not a list', plan: [{ content: 'P' }] } }],
  [{ kind: 'tool_use', name: 'TodoWriter', input: { todos: [{ content: 'not a todo tool' }] } }],
  [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: 'live shape, not persisted' }] } }],
  [{ kind: 'tool_use', name: 'TodoWrite', input: [{ content: 'array input' }] }],
  [{ kind: 'tool_use', name: 'TodoWrite', input: { todos: [] } }],
  [{ kind: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: 'All done', status: 'completed' }] } }],
  [{ kind: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: 'Crane ✓ 🚢', status: 'COMPLETED' }, { content: 'x', status: 7 }] } }],
  [null, 3, { kind: 'tool_use', name: 5 }, { kind: 'tool_use', name: 'x__todowrite', input: { todos: [{ content: 'suffix name' }] } }],
];
const todoRecalls = todoEvents.map((events) => {
  const input = contracts.latestTodoWriteInputFromEvents(events);
  const recalled = contracts.recalledTodosFromTodoWriteInput(input);
  return { events, input: input === undefined ? null : input, recalled, rendered: contracts.renderUnfinishedTodoRecall(recalled) };
});
const signalTexts = [
  'Make a gate log page', 'Make a pitch deck for the yard', 'slides', 'Slideshow!', 'PowerPoint', 'keynote-style', 'a carousel', '做一个幻灯片',
  'Add a logo image', 'a short video', 'voiceover please', 'icon set', '配图', 'An iOS app', 'Android app', 'responsive page', 'mobile app for the gate',
  'iPhone mockup', 'pixel 8 layout', '苹果 手机 应用', '手机端', 'desktop app', 'phone app that is responsive', 'superslides', 'decking', 'images_dir', 'émage', 'xios',
  '## user\nMake a deck\n## assistant\nHere are slides', '## assistant\nslides?\n## user\nno, a page', '[form answers — discovery]\n- Output (slides): a page',
  'Logo', 'résumé page', 'ſlides', 'ios', 'the deck_chair', 'Deck.', 'my-deck', 'pptx', 'mobile-first app',
  // OD-B19: the exact detectors (JavaScript \s, ASCII-only case folding, form-answer narrowing).
  'POWER\u00a0POINT', 'ımage and ſlides', '[form answers — discovery]\n- Output (slides): a page\r\n- Tone: slides\r', '## context warning\nslides\n## user\nkeep a page',
  'pixel\u00a08 phone', '苹果\u3000手机', 'a responsive mobile app', 'desktop phone app', 'HARMONY OS', 'galaxy s24 ultra', 'App Store page', '\r\n## assistant\r\nslides\r\n## user\r\nlogo', '[Form Answers]\n  - Kind :  deck  ', '[form answers — x]\n- noanswer\n-  : video',
];
const signals = signalTexts.map((text) => {
  const t = sys.extractUserAuthoredSignalText(text);
  return {
    text,
    deck: sys.detectDeckIntentSignal(t, t),
    media: sys.detectMediaIntentSignal(t, t),
    platform: sys.detectPlatformIntentSignal(t, t),
    devicePlatform: contracts.detectOdNextDevicePlatformFromText(t, t),
  };
});

// The redaction alone (redactPromptText), on texts made to sit on its edges.
const redactionTexts = [
  ...messages,
  'sk-lf-abcdefghijklmnop-', 'sk-abcdefghijklmnopqrst', 'xsk-abcdefghijklmnopqrstuv', 'sk-test-' + 'z'.repeat(19), 'ghs_' + 'Q'.repeat(36) + 'é',
  'AKIA' + 'A'.repeat(15) + 'a1', 'ghu_' + 'B'.repeat(40), 'xoxs-' + '9'.repeat(24), 'rk_test_' + 'R'.repeat(16), 'eyJa.eyJb.c', 'a@b.c', 'first.last+tag@sub.example.co.uk.', '0.0.0.0 256.1.1.1 01.02.03.004',
  '+44 20 7946 0958', '(415) 555-0134', '415 555 0134 5', '1-800-555-0199', '5550134', '+1(415)555-0134', '12-345-678-9012',
  '4012888888881881', '4012 8888 8888 1881', '4012-8888-8888-1882', '378282246310005 and 6011111111111117',
  'Authorization: Bearer abc', 'bearer ' + 'x'.repeat(20), 'xBearer ' + 'y'.repeat(20), 'Bearer\u3000' + 'z'.repeat(20) + '==',
  'X-API-KEY : "v a l" ; api-key=v2#x', '"x-goog-api-key": "abc"', '?Key=AbC&API_KEY=def#frag', 'curl https://h/p?api-key=1,2',
  'see /Users/a/b.txt.', '(/tmp/x)', '"/private/var/folders/x/y"', '[/home/u/f]', '@/opt/x', 'FILE://LOCALHOST/C:/x', 'at C:\\Users\\x and d:\\y', 'path\\\\server\\share',
  '/Users', '/Usersx/a', 'x/Users/a', 'tab\t/srv/x', '\u00a0/mnt/x', '\ufeff/app/x', '\u0085/app/x',
  '', 'plain words only', '你好 /Users/张三/文件', 'emoji 🚢 /tmp/🚢 file:///tmp/🚢',
];
const redactions = redactionTexts.map((text) => [text, pt.redactPromptText(text)]);


// ---- OD-B11: the OD Next bundle (the daemon's default composer: OD_NEXT_STRATEGY_ROLLOUT not off) ----
// The request-stage bundle a first turn of a plain project gets: what server.ts startChatRun sends the
// agent as the persisted final text, built at create time by strategies/od-next/initial-prompt-bundle-service.ts.
// Its head (core system prompt, session skills, active stages) comes from the bundled od-next-strategy
// plugin through the applied snapshot, so a few real turns are recorded from the compiled daemon (mock
// claude) and the head is read out of them; the rest is glued from the daemon's own functions as the
// bundle service glues them, checked byte for byte against those real turns, and recorded for many inputs.
const tis = await load('strategies/od-next/task-input-snapshot.js');
const fsp = await load('strategies/od-next/frozen-skill-package.js');
const stableSections = await load('prompts/stable-sections.js');
const mediaPolicy = await load('media/policy.js');
const odNextAssetsPath = resolve(root, 'crates/spekin-server/src/runs/prompt/od_next.json');
const odNextGoldenPath = resolve(root, 'crates/spekin-server/src/runs/golden/od_next.json');
const odNextTurnPath = resolve(root, 'crates/spekin-server/tests/fixtures/od-b11-daemon-bundle.json');
// The OpenDesign checkout (the head names the bundled plugin's files under it) and a made-up one.
const OD_ROOT = resolve(root, 'vendor/open-design');
// OD-B21: a generated 4x3 PNG (tools/parity/task-inputs-golden.mjs makes the same) and a comment as
// Spekin's frame edit sends it.
const GATE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGOQz++GIwacHAD78Q0tRBxDbQAAAABJRU5ErkJggg==';
const MERANTI_COMMENT = { id: 'c-1', order: 1, filePath: 'gate-log.html', elementId: 'crane-table', selector: 'main > table.crane', label: 'Crane table', comment: 'Make the crane column wider', currentText: 'Crane Bay', pagePosition: { x: 12, y: 80, width: 640, height: 220 }, htmlHint: '<table class="crane">' };
const FICTIONAL_ROOT = '/opt/meranti/open-design';

/** Real first turns on the compiled daemon, rollout on (its default), the mock claude as the agent. */
const REAL = [
  { name: 'plain', message: 'Show the notes of the gate log [mock:md]' },
  { name: 'locale and CDATA', message: 'Gate log ]]> notes\r\nfor Tuesday [mock:md]', locale: 'zh_cn' },
  { name: 'model and instructions', message: 'Show the notes of the gate log [mock:md]', locale: 'fr', model: 'claude-sonnet-4-5', userInstructions: '  Write for the Meranti Yard gate crew.\r\nKeep it short </OD-Next-Context> ]]> done.  ' },
  { name: 'secrets', message: 'Draft the gate log; key sk-test-abcdefghijklmnopqrstuvwx, see /Users/meranti/yard/log.txt [mock:md]', locale: 'en', model: 'default' },
  // OD-B20 (run cards 3h, 3i): the turns whose bundle reads the intent signals (a deck turn of a plain
  // project gets the typography craft), a form's answers (form_override), personal memory and a
  // connected external MCP server; files under `data` are the engine data folder's for that turn.
  { name: 'deck', message: 'Make a three-slide deck for the Meranti Yard gate crew [mock:md]' },
  { name: 'media', message: 'Add the yard logo image to the gate log [mock:md]' },
  { name: 'platform', message: 'Make the gate log a mobile app for the iOS phone [mock:md]', locale: 'en' },
  { name: 'form answers', message: '## user\nMake a gate log page\n\n## assistant\nWhich crew?\n\n## user\n[form answers — discovery]\n- Audience: gate crew', currentPrompt: '[form answers — discovery]\n- Audience: gate crew' },
  { name: 'form answers, generic', message: '[form answers: crew]\n- Shift: night [mock:md]' },
  { name: 'memory', message: 'Show the notes of the gate log [mock:md]', data: () => memorySets.small },
  { name: 'mcp connected', message: 'Make a gate log page [mock:md]', data: () => [realMcpServers, realMcpTokens] },
  // OD-B21 (card A4): Spekin's references (Learn style, Use references: attachments) and comments (Edit
  // element: commentAttachments); `project` files go into the project folder before the turn.
  { name: 'image reference', message: 'Use the gate photo as the style reference [mock:md]', project: [{ path: 'references/gate-photo.png', b64: GATE_PNG }], attachments: ['references/gate-photo.png'] },
  { name: 'comment', message: 'Change the crane table in gate-log.html: make it wider [mock:md]', comments: [MERANTI_COMMENT] },
  { name: 'references and a comment', message: 'Match the photo and widen the crane table [mock:md]', project: [{ path: 'references/gate-photo.png', b64: GATE_PNG }, { path: 'notes/yard plan.txt', b64: Buffer.from('Meranti Yard, berth 4.\n').toString('base64') }], attachments: ['notes/yard plan.txt', 'references/gate-photo.png'], comments: [MERANTI_COMMENT, { ...MERANTI_COMMENT, id: 'c-2', order: 2, elementId: 'bay-list', selector: 'ul.bays' }] },
];
// A connected external MCP server for a real turn (a token with no expiry) and one with no token.
const realMcpServers = { path: 'mcp-config.json', content: JSON.stringify({ servers: [
  { id: 'meranti-gate', transport: 'http', url: 'https://mcp.meranti-yard.example/mcp', label: 'Meranti Gate' },
  { id: 'yard-files', command: 'node', args: ['yard.js'], label: 'Yard files' },
] }) };
const realMcpTokens = mcpTokenFile({ 'meranti-gate': { accessToken: 'meranti-access-1', tokenType: 'Bearer', savedAt: 1 } });

async function recordOdNextTurns() {
  const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
  const fixture = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-odb11-golden-')));
  linkNodeTools(fixture);
  const data = join(fixture, 'data');
  const base = fixtureEnv(fixture);
  const port = await freePort();
  const cfg = { root, odDir: resolve(root, 'vendor/open-design'), data, odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), cloud: false, odPort: port, apiPort: port + 1, webPort: port + 2, engineRoutes: 'rust', engineRuns: 'daemon' };
  const env = daemonEnv({ ...base, PATH: resolve(root, 'tools/e2e/live/mock') + delimiter + base.PATH }, cfg);
  must(env.OD_NEXT_STRATEGY_ROLLOUT === undefined, 'the daemon is given no rollout setting');
  const OD = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(port), '--host', '127.0.0.1'], { cwd: cfg.odDir, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const turns = [];
  try {
    for (let at = Date.now(); ; ) {
      try { if ((await fetch(OD + '/api/health')).ok) break; } catch {}
      if (Date.now() - at > 90_000 || child.exitCode !== null) throw new Error('prompt-golden: the daemon did not start');
      await new Promise((r) => setTimeout(r, 300));
    }
    const post = async (path, body) => {
      const r = await fetch(OD + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const text = await r.text();
      if (r.status >= 300) throw new Error('prompt-golden: ' + path + ' ' + r.status + ' ' + text);
      return JSON.parse(text);
    };
    const configFile = join(data, 'od', 'app-config.json');
    for (const [i, turn] of REAL.entries()) {
      let config = {};
      try { config = JSON.parse(readFileSync(configFile, 'utf8')); } catch {}
      if (turn.userInstructions) config.customInstructions = turn.userInstructions; else delete config.customInstructions;
      writeFileSync(configFile, JSON.stringify(config));
      const id = 'meranti-odnext-' + i;
      const files = turn.data ? turn.data() : [];
      for (const f of files) {
        const path = join(data, 'od', f.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, f.content);
        if (f.mtimeMs) utimesSync(path, f.mtimeMs / 1000, f.mtimeMs / 1000);
      }
      await post('/api/projects', { id, conversationId: id + '-chat', name: 'Meranti gate log ' + i });
      for (const f of turn.project ?? []) {
        const path = join(data, 'od', 'projects', id, f.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, Buffer.from(f.b64, 'base64'));
      }
      const currentPrompt = turn.currentPrompt ?? turn.message;
      const body = { agentId: 'claude', projectId: id, conversationId: id + '-chat', message: turn.message, currentPrompt, userMessageId: id + '-ask', assistantMessageId: id + '-reply', clientRequestId: id, sessionMode: 'design', skillId: null, designSystemId: null, attachments: turn.attachments ?? [], commentAttachments: turn.comments ?? [], model: turn.model ?? null, ...(turn.locale !== undefined ? { locale: turn.locale } : {}) };
      const { runId } = await post('/api/runs', body);
      await (await fetch(OD + '/api/runs/' + runId + '/events')).text();
      const db = new DatabaseSync(join(data, 'od', 'app.sqlite'), { readOnly: true });
      const row = db.prepare('SELECT snapshot_id, prompt_bundle_text FROM strategy_task_executions WHERE conversation_id = ?').get(id + '-chat');
      const frozen = db.prepare('SELECT payload_json FROM strategy_task_frozen_skill_packages WHERE task_execution_id = (SELECT task_execution_id FROM strategy_task_executions WHERE conversation_id = ?)').get(id + '-chat');
      // OD-B21: the bundle's two fact slots from the daemon's frozen manifest.
      const taskRow = db.prepare('SELECT task_execution_id FROM strategy_task_executions WHERE conversation_id = ?').get(id + '-chat');
      db.close();
      must(row && frozen, 'the daemon took ' + turn.name + ' on the OD Next path');
      const state = JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8'));
      for (const f of files) rmSync(join(data, 'od', f.path.split('/')[0]), { recursive: true, force: true });
      const manifest = JSON.parse(readFileSync(join(data, 'od', 'od-next-task-inputs', taskRow.task_execution_id, 'manifest.json'), 'utf8'));
      const attachmentFacts = contracts.serializeOdNextAttachmentFactsV1(manifest.requestInputFacts);
      const workspaceFacts = contracts.serializeOdNextWorkspaceInputFactsV1(manifest.requestInputFacts);
      must(Boolean(attachmentFacts) === Boolean(turn.attachments?.length) && Boolean(workspaceFacts) === Boolean(turn.attachments?.length || turn.comments?.length), 'the frozen facts of ' + turn.name);
      const doneKey = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(row.prompt_bundle_text)?.[1];
      must(doneKey, 'the done key of ' + turn.name);
      turns.push({
        name: turn.name,
        input: { odRoot: OD_ROOT, locale: turn.locale ?? null, model: turn.model ?? null, userInstructions: turn.userInstructions ?? '', daemonUrl: OD, snapshotId: row.snapshot_id, doneKey, message: turn.message, currentPrompt, toolToken: true, data: files, nowMs: NOW, signals: { stored: null }, ...(attachmentFacts ? { attachments: attachmentFacts } : {}), ...(workspaceFacts ? { requestInputFacts: workspaceFacts } : {}) },
        bundle: row.prompt_bundle_text,
        promptTelemetry: state.promptTelemetry,
        promptCache: state.promptCache,
        frozenSkillPackage: JSON.parse(frozen.payload_json),
      });
    }
  } finally {
    child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 200));
    rmSync(fixture, { recursive: true, force: true });
  }
  return turns;
}

const realTurns = await recordOdNextTurns();
const parsedReal = realTurns.map((t) => contracts.parseOdNextPromptBundleV2(t.bundle));
const odNextHead = { coreSystemPrompt: parsedReal[0].coreSystemPrompt, sessionSkills: parsedReal[0].sessionSkills, activeStages: parsedReal[0].activeStages };
for (const p of parsedReal) {
  must(JSON.stringify({ coreSystemPrompt: p.coreSystemPrompt, sessionSkills: p.sessionSkills, activeStages: p.activeStages }) === JSON.stringify(odNextHead), 'every real turn has the same bundle head');
  must(p.taskMetadata.taskType === parsedReal[0].taskMetadata.taskType, 'every real turn has the same task type');
}
// The head names the bundled plugin's files by absolute path, so it depends on where OpenDesign is
// installed: the checkout's root is written {{OD_ROOT}} in od_next.json (no local path is committed),
// and the recorded cases use a made-up root.
const swapRoot = (value, to) => JSON.parse(JSON.stringify(value).split(JSON.stringify(OD_ROOT).slice(1, -1)).join(JSON.stringify(to).slice(1, -1)));
must(JSON.stringify(odNextHead).includes(OD_ROOT) && !JSON.stringify(odNextHead).includes('{{OD_ROOT}}') && !JSON.stringify(odNextHead).includes(FICTIONAL_ROOT), 'the head names the checkout root, and no placeholder');
const recipeIdentity = { ...parsedReal[0].context.recipeIdentity };
delete recipeIdentity.appliedSnapshot;
const planToolNote = sys.planToolNoteForRuntime('claude', 'claude-stream-json');
// OD-B20 (cards 3h, 3i): a discovery task never gets the deck framework (`deckIntent` is off for it and
// `resolveOdNextDeckFrameworkMode` answers none), but a deck turn of a project with no kind gets the
// typography craft, and personal memory is an instruction block.
const stableContext = (locale, userInstructions, extra = {}) => contracts.composeOdNextStrategyStableRequestContextV2({
  agentId: 'claude', streamFormat: 'claude-stream-json', planToolNote, executionProfile: 'filesystem', deckIntent: false, deckFrameworkMode: undefined,
  metadata: extra.metadata, template: undefined, exampleReference: undefined, memoryBody: extra.memoryBody ?? '', locale, sessionMode: 'design', userInstructions, projectInstructions: undefined,
  craftBody: extra.craftBody, craftSections: extra.craftSections,
}, 'filesystem');
// initial-prompt-bundle-service.ts: the OD Next form override (not exported).
function odNextFormOverride(currentPrompt) {
  const formAnswerMatch = FORM_ANSWERS_HEADER_RE.exec(typeof currentPrompt === 'string' ? currentPrompt : '');
  const formId = formAnswerMatch
    ? ((formAnswerMatch[1] || 'form').trim().replace(/[^\w.-]/g, '') || 'form').toLowerCase()
    : null;
  return formId
    ? formId === 'discovery' || formId === 'task-type'
      ? `The <user_first_prompt> contains submitted answers for the ${formId} form. Apply them to the active OD Next plan. Do not re-emit that answered form or repeat fields it already answered.`
      : `The <user_first_prompt> contains submitted answers for the ${formId} form. Treat them as the active user turn and do not replay the answered form.`
    : '';
}
const mediaExecution = mediaPolicy.parseMediaExecutionPolicyInput(undefined).policy;
const taskConfigText = (locale, model) => contracts.serializeOdNextTaskConfigurationV1(tis.buildOdNextTaskConfigurationV1({
  taskType: parsedReal[0].taskMetadata.taskType, locale: locale ?? undefined, selectedAgentId: 'claude', sessionMode: 'design', model: model ?? undefined,
  reasoning: undefined, serviceTier: undefined, mediaExecution, route: 'full_plan', mode: 'unresolved',
}));
// The frozen skill package of a turn that selected no skill (the same for every such turn).
const emptyPackage = realTurns[0].frozenSkillPackage;
must(emptyPackage.selections.length === 0 && realTurns.every((t) => JSON.stringify(t.frozenSkillPackage) === JSON.stringify(emptyPackage)), 'the empty frozen skill package');

/** initial-prompt-bundle-service.ts for a plain first turn, then the start's promptTelemetry and promptCache. */
function composeOdNext(input, derived = {}) {
  const head = input.odRoot === OD_ROOT ? odNextHead : swapRoot(odNextHead, input.odRoot);
  const locale = typeof input.locale === 'string' ? input.locale : undefined;
  const userPrompt = pi.resolveOdNextRequestUserPrompt({ message: input.message, currentPrompt: input.currentPrompt, hasCurrentPrompt: true });
  const runtimeToolPrompt = srv.createAgentRuntimeToolPrompt(input.daemonUrl, { token: 'available' });
  // OD-B19 (A3): the body's systemPrompt (initial-prompt-bundle-service.ts).
  const clientSystemPrompt = [contracts.renderChatTurnHostProtocolInstructions(input.doneKey, 'od_next_request', locale).text, typeof input.systemPrompt === 'string' ? input.systemPrompt : ''].filter(Boolean).join(SEP);
  const { composedPrompt } = pi.composeChatAgentTextPayload({
    formOverride: odNextFormOverride(input.currentPrompt), daemonSystemPrompt: '', runtimeToolPrompt, researchCommandContract: '', runContextPrompt: '',
    connectedExternalMcpReference: sys.renderConnectedExternalMcpDirective(derived.connectedMcp ?? []), browserUnavailableGuard: browser.renderBrowserUseUnavailablePrompt(null),
    titleGenerationDirective: '', clientSystemPrompt, cwdReference: '', linkedDirectoryReferences: '', echoGuard: contracts.OD_NEXT_BUNDLE_ECHO_GUARD_V2,
    requestOrStageText: userPrompt, projectAttachmentReferences: '', commentAttachmentReferences: '', imageReferences: '',
    odNextRequestBundle: {
      head,
      recipeIdentity: { ...recipeIdentity, appliedSnapshot: input.snapshotId },
      runtimeFacts: '',
      taskType: parsedReal[0].taskMetadata.taskType,
      attachments: input.attachments ?? '',
      taskConfiguration: taskConfigText(input.locale, input.model),
      stableContext: stableContext(locale, input.userInstructions, { metadata: input.metadata, memoryBody: derived.memoryBody, craftBody: derived.craftBody, craftSections: derived.craftSections }),
      priorTranscript: input.priorTranscript ?? '',
      frozenSkillPackage: fsp.renderFrozenSkillRosterContext(emptyPackage),
      requestInputFacts: input.requestInputFacts ?? '',
      userSelectedSkills: fsp.resolveFrozenSkillBundleBodies(emptyPackage),
    },
    strategyInputStage: 'request',
  });
  // At the start (server.ts): the bundle is the persisted final text; the stable hash covers no
  // composed system prompt (none is composed for a task run), the run's own tool prompt and no body
  // systemPrompt.
  const startToolPrompt = srv.createAgentRuntimeToolPrompt(input.daemonUrl, input.toolToken ? { token: 'granted' } : null);
  const currentStableHash = asr.hashStableInstructions(['', '', startToolPrompt, input.systemPrompt].map((p) => (typeof p === 'string' ? p.trim() : '')).join(SEP));
  const sections = stableSections.computeStableSectionHashes({ runtimeToolPrompt: startToolPrompt, clientSystemPrompt: input.systemPrompt });
  const utf8Bytes = Buffer.byteLength(composedPrompt);
  const sha256 = createHash('sha256').update(composedPrompt, 'utf8').digest('hex');
  const promptTelemetry = pt.bindOdNextExactSendPromptEvidence({
    telemetry: pt.buildPromptStackTelemetry({ composedPrompt, sections: [{ kind: 'odNextExactFinalText', content: composedPrompt }] }),
    finalText: composedPrompt,
    persisted: { text: composedPrompt, utf8Bytes, sha256, kind: 'bundle', schema: contracts.OD_NEXT_PROMPT_BUNDLE_SCHEMA_V2 },
    stage: 'request',
  });
  const promptCache = pi.describeStablePromptCache({ isResuming: false, storedStablePromptHash: null, currentStableHash, storedStableSections: null, currentStableSections: sections });
  return { bundle: composedPrompt, promptTelemetry, promptCache, stableHash: currentStableHash, stableSections: stableSections.serializeStableSections(sections) };
}

// The glue against the real turns, byte for byte.
for (const turn of realTurns) {
  const { derived: turnDerived, record: turnRecord } = await derive(turn.input);
  turn.record = turnRecord;
  const glued = composeOdNext(turn.input, turnDerived);
  must(glued.bundle === turn.bundle, 'glued bundle = the daemon\'s, ' + turn.name);
  must(JSON.stringify(glued.promptTelemetry) === JSON.stringify(turn.promptTelemetry), 'glued promptTelemetry = the daemon\'s, ' + turn.name);
  must(JSON.stringify(glued.promptCache) === JSON.stringify(turn.promptCache), 'glued promptCache = the daemon\'s, ' + turn.name);
}

// ---- the text, cut out ----
const stableBase = stableContext(undefined, '');
const stableOpen = '<od-next-context kind="fact" name="runtime-selection">\n';
const preambleEnd = stableBase.indexOf(stableOpen);
must(preambleEnd > 0, 'stable context preamble');
const close = '\n</od-next-context>';
const selectionEnd = stableBase.indexOf(close, preambleEnd) + close.length;
const fixedBlocks = stableBase.slice(selectionEnd);
must(fixedBlocks.startsWith('\n\n'), 'fixed stable blocks follow the runtime selection');
const withUserSentinel = stableContext(undefined, 'SENTINEL-USER-TEXT');
must(withUserSentinel.startsWith(stableBase), 'user instructions come after the fixed blocks');
const userBlock = withUserSentinel.slice(stableBase.length);
must(userBlock.split('SENTINEL-USER-TEXT').length === 2, 'user instructions block');
// The marker renderer only takes a 16-hex key, so a hex sentinel stands for it.
const keySentinel = 'f0e1d2c3b4a59687';
const productionReadyKeyed = contracts.renderChatTurnHostProtocolInstructions(keySentinel, 'od_next_request', undefined).text;
must(productionReadyKeyed.split(keySentinel).length === 2 && !productionReadyKeyed.includes('{{'), 'production-ready text has one key');
const productionReady = productionReadyKeyed.replace(keySentinel, '{{KEY}}');
must(contracts.renderChatTurnHostProtocolInstructions('0123456789abcdef', 'od_next_request', 'zh-CN').text === productionReady.replace('{{KEY}}', '0123456789abcdef'), 'production-ready text does not read the locale');
const configNoModel = taskConfigText('en', undefined);
const configModel = taskConfigText('en', 'SENTINEL-MODEL');
must(configNoModel.split('"locale":"en"').length === 2 && configModel.split('"locale":"en"').length === 2 && configModel.split('"SENTINEL-MODEL"').length === 2, 'task configuration placeholders');
// Intl.Locale canonical forms the Rust side cannot derive by casing alone (two-letter language and region).
const letters = 'abcdefghijklmnopqrstuvwxyz';
const pairs = [...letters].flatMap((a) => [...letters].map((b) => a + b));
const intl = (tag) => { try { return new Intl.Locale(tag).toString(); } catch { return null; } };
const languageExceptions = Object.fromEntries(pairs.filter((l) => intl(l) !== l).map((l) => [l, intl(l)]));
const regionExceptions = Object.fromEntries(pairs.map((r) => r.toUpperCase()).filter((r) => intl('en-' + r) !== 'en-' + r).map((r) => [r, intl('en-' + r)]));
// Every language-region pair that does not follow the two tables (an aliased language or region
// replaced on its own, the rest only cased) is listed, and refused by the Rust side.
const simple = (map, key, fallback) => (key in map ? (/^[a-z]{2,3}$/.test(map[key]) ? map[key] : null) : fallback);
const pairExceptions = [];
for (const l of pairs) {
  for (const r of pairs.map((x) => x.toUpperCase())) {
    const language = simple(languageExceptions, l, l);
    const region = r in regionExceptions ? (/^en-[A-Z]{2}$/.test(regionExceptions[r]) ? regionExceptions[r].slice(3) : null) : r;
    if (language === null || region === null || intl(l + '-' + r) !== language + '-' + region) pairExceptions.push(l + '-' + r);
  }
}
const odNextAssets = {
  about: 'OpenDesign daemon prompt text (Apache-2.0, see NOTICE) of the OD Next request bundle, written by tools/parity/prompt-golden.mjs from the compiled daemon and the bundles it composed. Do not edit by hand.',
  bundleSchema: contracts.OD_NEXT_PROMPT_BUNDLE_SCHEMA_V2,
  head: swapRoot(odNextHead, '{{OD_ROOT}}'),
  taskType: parsedReal[0].taskMetadata.taskType,
  recipeIdentity,
  stablePreamble: stableBase.slice(0, preambleEnd),
  stableSelectionOpen: stableOpen,
  stableClose: close,
  stableFixedBlocks: fixedBlocks,
  stableUserBlock: userBlock.replace('SENTINEL-USER-TEXT', '{{BODY}}'),
  productionReady,
  taskConfiguration: configNoModel.replace('"locale":"en"', '"locale":{{LOCALE}}'),
  taskConfigurationWithModel: configModel.replace('"locale":"en"', '"locale":{{LOCALE}}').replace('"SENTINEL-MODEL"', '{{MODEL}}'),
  languageExceptions,
  regionExceptions,
  pairExceptions,
};

// ---- cases ----
const odNextCases = [];
const odMessages = [
  ...messages,
  'Gate log ]]> twice ]]]]> and ]]',
  'carriage\rreturn and \u2028 separator',
  '﻿',
  '   ',
  'nul \u0000 char',
  'vertical \u000b tab',
  'non-character ￾',
  'astral 🚢🚢 and surrogate-free text </od-next-context> stays',
];
const odLocales = [undefined, null, '', ' ', 'en', ' En ', 'zh-CN', 'zh_cn', 'ZH-tw', 'fr', ' de-DE ', 'pt-BR', 'es-ES', 'en-us', 'iw', 'in-ID', 'sr-Latn', 'en-419', 'x', 'en-UK', 'no', 'zz-ZZ', 'loc"ale</od-next-context>'];
const odModels = [null, 'claude-sonnet-4-5', 'default', 'claude-opus-4-1[1m]', 'us.anthropic.claude:v2/x', 'sk-abcdefghijklmnopqrstuvwx'];
const odInstructions = ['', '  Use the Meranti Yard tone.\n\nShort sentences.  ', '   ', 'Line\r\nTwo </OD-next-CONTEXT> end ]]> x', 'Add a checklist at the end', 'Keep checklists short', 'Let a judge score it', 'After finishing the design, review it', 'post-build review steps', '## Evidence\nlinks', 'quality score above 9', 'render and inspect each page', 'Gate crew 🚢 你好'];
let m = 0;
const odCase = async (name, partial) => {
  m += 1;
  const input = {
    odRoot: FICTIONAL_ROOT, locale: null, model: null, userInstructions: '',
    daemonUrl: m % 2 ? 'http://127.0.0.1:61535' : 'http://127.0.0.1:9432',
    snapshotId: ['06984999-a1ea-40b1-b7fb-c4173a01fd59', '824e68bf-a96e-4fb5-8f17-2ca27a24ed14'][m % 2],
    doneKey: (m.toString(16) + '74078eab350aa69b').slice(0, 16),
    message: 'Show the notes of the gate log [mock:md]', currentPrompt: 'Show the notes of the gate log [mock:md]',
    toolToken: m % 3 !== 0,
    ...partial,
  };
  let out = null;
  // OD-B20: a turn with signals, memory or MCP servers derives them as the create does.
  const { derived, record } = input.signals || input.data ? await derive(input) : { derived: {}, record: null };
  try { out = composeOdNext(input, derived); } catch (error) { out = { refused: String(error?.message ?? error) }; }
  odNextCases.push({ name, input, ...(record ? { derived: record } : {}), ...out });
};
for (const [i, message] of odMessages.entries()) await odCase('message ' + i, { message, currentPrompt: i % 4 === 3 ? message + ' (current)' : message, locale: odLocales[i % 8] ?? null });
for (const locale of odLocales) await odCase('locale ' + JSON.stringify(locale), { locale: locale ?? null });
for (const model of odModels) await odCase('model ' + JSON.stringify(model), { model, locale: 'en' });
for (const text of odInstructions) await odCase('instructions ' + JSON.stringify(text.slice(0, 24)), { userInstructions: text, locale: 'fr' });
// OD-B19 (A3): a project with a design system sends its accepted instructions as the body's systemPrompt.
for (const [i, systemPrompt] of [designSystemInstructions, '  ' + designSystemInstructions + '\n\n', '', '   ', 'One ]]> line \u2028 sep', 'nul \u0000 char'].entries()) {
  await odCase('systemPrompt ' + i, { systemPrompt, locale: ['zh-CN', null, 'fr'][i % 3] });
}
// OD-B20 (cards 3h, 3i): turns whose bundle reads the latched intent signals, a form's answers,
// personal memory and the connected external MCP servers, derived as the create derives them.
const sig = (over) => ({ signals: { stored: null }, data: [], nowMs: NOW, ...over });
const spekinMetadata = { kind: 'prototype', skipDiscoveryBrief: true, scenarioBinding: { pluginId: 'example-web-prototype' } };
for (const [name, message] of [['deck', 'Make a three-slide deck for the Meranti Yard gate crew'], ['pitch deck', 'A pitch deck with slides for the yard'], ['media', 'Add the yard logo image to the gate log'], ['platform', 'Make the gate log a mobile app for the iOS phone'], ['android', 'An Android app for the gate crew'], ['all signals', 'A pitch deck with a logo image for the iOS app'], ['no signal', 'Show the notes of the gate log'], ['chinese deck', '给码头做一个演示']]) {
  await odCase('signals ' + name, sig({ message, currentPrompt: message }));
}
await odCase('signals latched deck', sig({ signals: { stored: '{"deck":true,"media":false,"platform":false}' } }));
await odCase('signals latched all', sig({ signals: { stored: allSignals } }));
await odCase('signals deck in a transcript only', sig({ message: '## user\nA pitch deck\n\n## assistant\nDone.\n\n## user\nShow the notes', currentPrompt: 'Show the notes' }));
await odCase('signals deck, spekin project', sig({ message: 'Make a three-slide deck for the gate crew', currentPrompt: 'Make a three-slide deck for the gate crew', metadata: spekinMetadata }));
await odCase('signals deck, kind other', sig({ message: 'Make a three-slide deck for the gate crew', currentPrompt: 'Make a three-slide deck for the gate crew', metadata: { kind: 'other' } }));
await odCase('signals deck, own craft', sig({ message: 'A deck for the gate crew', currentPrompt: 'A deck for the gate crew', craft: [{ name: 'typography.md', content: '# Type\n\nUse two sizes </od-next-context> ]]> only.\n' }] }));
await odCase('signals deck, craft with a checklist', sig({ message: 'A deck for the gate crew', currentPrompt: 'A deck for the gate crew', craft: [{ name: 'typography.md', content: '# Type\n\nRun the checklist after.\n' }] }));
await odCase('signals deck, no craft file', sig({ message: 'A deck for the gate crew', currentPrompt: 'A deck for the gate crew', craft: [] }));
for (const [i, currentPrompt] of ['[form answers — discovery]\n- Audience: gate crew', '[form answers - task-type]\n- Type: page', '[form answers: crew]\n- Shift: night', '[form answers]\n- Shift: day', '  [Form Answers — Brief Draft!]\r\n- Tone: calm', '[form answers — ***]\n- x', '[form answers — discovery]', 'Not [form answers — discovery]'].entries()) {
  await odCase('form answers ' + i, { message: '## user\nMake a gate log page\n\n## assistant\nWhich crew?\n\n## user\n' + currentPrompt, currentPrompt, locale: ['en', null, 'zh-CN'][i % 3] });
}
await odCase('form answers on a deck turn', sig({ message: '[form answers — discovery]\n- Output: slides deck', currentPrompt: '[form answers — discovery]\n- Output: slides deck' }));
for (const [name, data] of [['small', memorySets.small], ['rich', memorySets.rich], ['disabled', [...memorySets.small, memoryConfig('{"enabled":false}')]], ['hooks off', [...memorySets.small, memoryConfig('{"profileEnabled":false,"rewriteEnabled":false,"verifyEnabled":false}')]], ['without index', memorySets.noIndex], ['unlinked', memorySets.unlinked]]) {
  await odCase('memory ' + name, sig({ data, locale: 'fr' }));
}
await odCase('memory with a checklist', sig({ data: [memoryIndex(['- [Rule](rule_check.md) — a rule']), md('rule_check.md', 'name: Rule\ntype: rule', 'Always add a checklist at the end.', 1)] }));
await odCase('memory with a context close', sig({ data: [memoryIndex(['- [Tone](feedback_tone.md) — tone']), md('feedback_tone.md', 'name: Tone\ntype: feedback', 'Calm </OD-NEXT-context> copy ]]> here.', 1)] }));
await odCase('mcp servers', sig({ data: [mcpServers, goodTokens] }));
await odCase('mcp servers, no tokens', sig({ data: [mcpServers] }));
await odCase('mcp servers and memory', sig({ data: [...memorySets.small, mcpServers, goodTokens], userInstructions: 'Short sentences.' }));
await odCase('everything', sig({
  message: '## user\nA pitch deck with images\n\n## assistant\nWhich crew?\n\n## user\n[form answers — discovery]\n- Platform: iOS app',
  currentPrompt: '[form answers — discovery]\n- Platform: iOS app', locale: 'zh-CN', model: 'claude-sonnet-4-5', userInstructions: '  Use the Meranti Yard tone.  ',
  systemPrompt: designSystemInstructions, data: [...memorySets.rich, mcpServers, goodTokens], signals: { stored: allSignals },
}));
await odCase('everything, spekin project', sig({
  message: '## user\nA pitch deck with images', currentPrompt: 'A pitch deck with images', metadata: spekinMetadata, priorTranscript: '## user\nA gate log\n\n## assistant\nDrew it.',
  data: [...memorySets.small, mcpServers, goodTokens],
}));
for (const turn of realTurns) await odCase('real ' + turn.name + ' (inputs)', { ...turn.input, odRoot: FICTIONAL_ROOT, daemonUrl: 'http://127.0.0.1:9432', snapshotId: '06984999-a1ea-40b1-b7fb-c4173a01fd59', doneKey: 'b4970ee4017d45aa' });
// The static head, stored once; each case keeps what follows it. The kept redacted text of the
// bundle is stored as its SHA-256.
const odPrefix = odNextCases.find((c) => c.bundle).bundle.slice(0, odNextCases.find((c) => c.bundle).bundle.indexOf('  <task_metadata>'));
const odGoldenCases = odNextCases.map((c) => {
  if (!c.bundle) return c;
  must(c.bundle.startsWith(odPrefix), 'every bundle starts with the head');
  const telemetry = JSON.parse(JSON.stringify(c.promptTelemetry));
  for (const s of telemetry.sections) if (typeof s.redactedContent === 'string') { s.redactedContentSha256 = createHash('sha256').update(s.redactedContent).digest('hex'); delete s.redactedContent; }
  return { name: c.name, input: c.input, ...(c.derived ? { derived: c.derived } : {}), bundleTail: c.bundle.slice(odPrefix.length), promptTelemetry: JSON.stringify(telemetry), promptCache: JSON.stringify(c.promptCache), stableHash: c.stableHash, stableSections: c.stableSections };
});
const odNextAssetsText = JSON.stringify(odNextAssets, null, 1) + '\n';
const odNextGoldenText = JSON.stringify({ about: 'Written by tools/parity/prompt-golden.mjs from the compiled daemon (OD-B11): OD Next request bundles glued from the daemon\'s functions, the glue checked against real daemon turns.', prefix: odPrefix, cases: odGoldenCases }) + '\n';
// The real turns, kept with the checkout's root written as the made-up one (the bundle is then the
// daemon's for that install; promptTelemetry, which fingerprints the paths, is left out).
const odNextTurnText = JSON.stringify({ about: 'Real first turns of the compiled daemon with the OD Next rollout on (mock claude), recorded by tools/parity/prompt-golden.mjs --write (OD-B11), the OpenDesign checkout written as ' + FICTIONAL_ROOT + '.', turns: realTurns.map((t) => ({ name: t.name, input: { ...t.input, odRoot: FICTIONAL_ROOT }, derived: t.record, bundle: t.bundle.split(OD_ROOT).join(FICTIONAL_ROOT), promptCache: t.promptCache })) }, null, 1) + '\n';
must(!odNextTurnText.includes(root) && !odNextGoldenText.includes(root) && !odNextAssetsText.includes(root), 'no local path in the OD Next files');


// ---- OD-B15: follow-up turns (run cards 3f-1 to 3f-3) ----
// The production continuation after a production-ready marker (marker-continuation.ts), its cold
// production bundle (cold-production.ts), the follow-up task's prior transcript (task-handoff.ts)
// and its resumed delta (request-resume.ts), each from the compiled daemon; the text pieces Rust
// needs are cut out with sentinels.
const cold = await load('strategies/od-next/cold-production.js');
const resume = await load('strategies/od-next/request-resume.js');
const handoff = await load('strategies/od-next/task-handoff.js');
const dbm = await load('db.js');
const followAssetsPath = resolve(root, 'crates/spekin-server/src/runs/prompt/od_next_follow.json');
const followGoldenPath = resolve(root, 'crates/spekin-server/src/runs/golden/od_next_follow.json');
const hostSentinel = 'SENTINEL-HOST-PROTOCOL';
const payloadKeyed = contracts.parseOdNextRequestTurnV1(contracts.composeOdNextMarkerProductionTurn({ taskExecutionId: 'odnext_sentinel', taskRunIndex: 1, hostProtocolText: hostSentinel })).payload;
must(payloadKeyed.split(hostSentinel).length === 2 && payloadKeyed.endsWith(hostSentinel), 'the production payload ends with the host protocol');
const productionKeyed = contracts.renderChatTurnHostProtocolInstructions(keySentinel, 'od_next_production', undefined).text;
const ordinaryKeyed = contracts.renderChatTurnHostProtocolInstructions(keySentinel, 'ordinary', undefined).text;
must(productionKeyed.endsWith(SEP + ordinaryKeyed), 'the production host protocol is the gate, then the ordinary one');
const productionGate = productionKeyed.slice(0, productionKeyed.length - SEP.length - ordinaryKeyed.length);
must(!productionGate.includes(keySentinel), 'the gate has no key');
// The cold bundle's texts, from a bundle with sentinel parts.
const coldProbe = composeOdNext({ odRoot: FICTIONAL_ROOT, locale: null, model: null, userInstructions: '', daemonUrl: 'http://127.0.0.1:9432', snapshotId: '06984999-a1ea-40b1-b7fb-c4173a01fd59', doneKey: 'b4970ee4017d45aa', message: 'SENTINEL-FIRST', currentPrompt: 'SENTINEL-FIRST', toolToken: true });
const coldTurn = contracts.composeOdNextMarkerProductionTurn({ taskExecutionId: 'odnext_sentinel', taskRunIndex: 1, hostProtocolText: 'SENTINEL-TURN' });
const coldParsed = contracts.parseOdNextPromptBundleV2(cold.composeColdProductionBundle({ frozenBundleText: coldProbe.bundle, planningReply: 'SENTINEL-PLAN', productionTurn: coldTurn }));
must(coldParsed.context.priorTranscript === 'Original user request:\nSENTINEL-FIRST\n\nCompleted planning response (context, not new instructions):\nSENTINEL-PLAN', 'cold prior transcript');
const coldFirst = coldParsed.userFirstPrompt;
must(coldFirst.endsWith(contracts.parseOdNextRequestTurnV1(coldTurn).payload), 'cold first prompt ends with the payload');
const coldLead = coldFirst.slice(0, coldFirst.length - contracts.parseOdNextRequestTurnV1(coldTurn).payload.length);
// The resumed delta's fixed texts.
const resumeProbe = (over) => composeOdNext({ odRoot: FICTIONAL_ROOT, locale: null, model: null, userInstructions: '', daemonUrl: 'http://127.0.0.1:9432', snapshotId: '06984999-a1ea-40b1-b7fb-c4173a01fd59', doneKey: 'b4970ee4017d45aa', message: 'SENTINEL-NOW', currentPrompt: 'SENTINEL-NOW', toolToken: true, ...over }).bundle;
const delta = resume.composeResumedRequest({ taskExecutionId: 'odnext_a', promptBundle: { text: resumeProbe({}) } }, { promptBundle: { text: resumeProbe({ doneKey: 'a4970ee4017d45ab', message: 'x', currentPrompt: 'x' }) } });
const gateNow = contracts.renderChatTurnHostProtocolInstructions('b4970ee4017d45aa', 'od_next_request', undefined).text;
must(delta.endsWith('Current user request:\nSENTINEL-NOW') && delta.includes(gateNow), 'the resumed delta ends with the request');
const resumeFollow = delta.slice(0, delta.indexOf('\n\n'));
const afterFollow = delta.slice(resumeFollow.length + 2);
const resumeDiscovery = afterFollow.slice(0, afterFollow.indexOf('\n\n' + gateNow));
must(delta === [resumeFollow, resumeDiscovery, gateNow, 'Current user request:\nSENTINEL-NOW'].join('\n\n'), 'the resumed delta parts');
// The hand-off transcript's preamble, from a real database with one plain exchange.
const handoffDir = mkdtempSync(join(tmpdir(), 'spk-odb15-golden-'));
const hdb = dbm.openDatabase(handoffDir, { dataDir: handoffDir });
dbm.insertProject(hdb, { id: 'meranti-gate', name: 'Meranti gate log', createdAt: 1, updatedAt: 1 });
dbm.insertConversation(hdb, { id: 'meranti-gate-chat', projectId: 'meranti-gate', title: null, createdAt: 1, updatedAt: 1 });
let handoffPosition = 0;
const handoffCases = [];
const transcriptOf = (name, messages, task) => {
  hdb.prepare('DELETE FROM messages').run();
  for (const m of messages) dbm.upsertMessage(hdb, 'meranti-gate-chat', { id: m.id, role: m.role, content: m.content, createdAt: 10 + (handoffPosition += 1), runId: m.runId, runStatus: m.runId ? 'succeeded' : undefined, producedFiles: m.producedFiles });
  const out = handoff.strategyHandoffTranscript(hdb, { conversationId: 'meranti-gate-chat', promptBundle: { text: task.bundle }, latestRunId: task.latestRunId, inputStage: task.inputStage, outcome: task.outcome });
  handoffCases.push({ name, messages, task: { firstPrompt: contracts.parseOdNextPromptBundleV2(task.bundle).userFirstPrompt, latestRunId: task.latestRunId, inputStage: task.inputStage, outcome: task.outcome }, transcript: out });
  return out;
};
const plainTask = { bundle: resumeProbe({ message: 'Make a gate log page [mock:ready]', currentPrompt: 'Make a gate log page [mock:ready]' }), latestRunId: 'run-2', inputStage: 'production', outcome: 'completed' };
const probeTranscript = transcriptOf('probe', [{ id: 'u1', role: 'user', content: 'SENTINEL-USER' }, { id: 'a1', role: 'assistant', content: 'SENTINEL-REPLY', runId: 'run-2' }], plainTask);
must(probeTranscript.endsWith('\n\nOriginal user request:\nMake a gate log page [mock:ready]\n\nPrevious host state: production/completed.\n\nuser: SENTINEL-USER\n\nassistant: SENTINEL-REPLY'), 'hand-off transcript shape');
const handoffPreamble = probeTranscript.slice(0, probeTranscript.indexOf('\n\nOriginal user request:\n'));
// The intent signals a production run latches onto its conversation (server.ts: the turn's own text
// is its message and current prompt, scanned as the user's words).
const signalsOf = (text) => {
  const texts = [sys.extractUserAuthoredSignalText(text), sys.extractUserAuthoredSignalText(text)];
  return JSON.stringify({ deck: sys.detectDeckIntentSignal(...texts), media: sys.detectMediaIntentSignal(...texts), platform: sys.detectPlatformIntentSignal(...texts), devicePlatform: contracts.detectOdNextDevicePlatformFromText(...texts) ?? null });
};
const followAssets = {
  requestTurnSchema: contracts.OD_NEXT_REQUEST_TURN_SCHEMA_V1,
  resumeRequestSchema: contracts.OD_NEXT_RESUME_REQUEST_SCHEMA,
  productionPayload: payloadKeyed.replace(hostSentinel, '{{HOST}}'),
  productionGate,
  coldLead,
  resumeFollow,
  resumeDiscovery,
  handoffPreamble,
};
// Cases: production turns, cold bundles, follow-up bundles, resumed deltas, transcripts.
const followCases = { turns: [], cold: [], followUps: [], resumed: [], transcripts: handoffCases };
const turnLocales = [undefined, 'en', 'zh-CN', 'zh_cn', 'fr', 'de-DE', 'ja', 'pt-BR'];
for (const [i, locale] of turnLocales.entries()) {
  const key = ((i + 3) * 0x1f3b5d79).toString(16).padStart(8, '0') + '0123abcd';
  const input = { taskExecutionId: 'odnext_' + 'b326836d71674c128e09f297b773865' + i, taskRunIndex: 1 + (i % 3), key: key.slice(0, 16), locale: locale ?? null };
  const text = contracts.composeOdNextMarkerProductionTurn({ taskExecutionId: input.taskExecutionId, taskRunIndex: input.taskRunIndex, hostProtocolText: contracts.renderChatTurnHostProtocolInstructions(input.key, 'od_next_production', locale).text });
  followCases.turns.push({ input, text });
}
const productionSignals = signalsOf(followCases.turns[0].text);
must(followCases.turns.every((t) => signalsOf(t.text) === productionSignals), 'every production turn latches the same intent signals');
followAssets.productionSignals = productionSignals;
const firstInputs = (over) => ({ odRoot: FICTIONAL_ROOT, locale: null, model: null, userInstructions: '', daemonUrl: 'http://127.0.0.1:9432', snapshotId: '06984999-a1ea-40b1-b7fb-c4173a01fd59', doneKey: 'b4970ee4017d45aa', message: 'Make a gate log page [mock:ready]', currentPrompt: 'Make a gate log page [mock:ready]', toolToken: true, ...over });
const coldFirsts = [firstInputs({}), firstInputs({ locale: 'zh-CN', userInstructions: 'Keep the Meranti Yard colours.' }), firstInputs({ model: 'claude-sonnet-4-5', message: 'Gate log ]]> twice', currentPrompt: 'Gate log ]]> twice' }), firstInputs({ locale: 'fr', userInstructions: 'Line\r\nTwo </OD-next-CONTEXT> end ]]> x', priorTranscript: 'user: earlier\n\nassistant: earlier reply' })];
const plans = ['Plan: one page for the Meranti Yard gate log, with the day\'s entries in a table.\n', 'Plan ]]> with a split\r\nand CRLF', '计划：一页。', '  spaced plan  '];
for (const [i, first] of coldFirsts.entries()) {
  const frozen = composeOdNext(first).bundle;
  const turn = followCases.turns[i % followCases.turns.length];
  const out = cold.composeColdProductionBundle({ frozenBundleText: frozen, planningReply: plans[i], productionTurn: turn.text });
  must(out.startsWith(odPrefix), 'cold bundle keeps the head');
  followCases.cold.push({ first, planningReply: plans[i], productionTurn: turn.text, bundleTail: out.slice(odPrefix.length), sha256: createHash('sha256').update(out).digest('hex') });
}
const transcripts = ['', probeTranscript, 'Historical ]]> context\r\nwith CRLF', '   '];
for (const [i, priorTranscript] of transcripts.entries()) {
  const input = firstInputs({ message: 'Change it [mock:v2]', currentPrompt: 'Change it [mock:v2]', priorTranscript, locale: [null, 'en', 'zh-CN', 'fr'][i], doneKey: '33d8d786349de4bc' });
  const out = composeOdNext(input);
  followCases.followUps.push({ input, bundleTail: out.bundle.slice(odPrefix.length), promptTelemetry: JSON.stringify(out.promptTelemetry, (k, v) => (k === 'redactedContent' ? undefined : v)), sha256: createHash('sha256').update(out.bundle).digest('hex') });
}
const resumePairs = [
  ['same inputs', {}, {}],
  ['another engine address', { daemonUrl: 'http://127.0.0.1:61535' }, {}],
  ['user instructions changed', { userInstructions: 'Keep the Meranti Yard colours.' }, {}],
  ['locale changed', { locale: 'zh-CN' }, {}],
  ['model changed', { model: 'claude-sonnet-4-5' }, {}],
  ['both with instructions', { userInstructions: 'Keep the Meranti Yard colours.' }, { userInstructions: 'Keep the Meranti Yard colours.' }],
  ['with a transcript', { priorTranscript: probeTranscript }, {}],
  ['zh both', { locale: 'zh-CN', message: '改一下', currentPrompt: '改一下' }, { locale: 'zh-CN' }],
];
for (const [name, now, before] of resumePairs) {
  const current = firstInputs({ message: 'Change it [mock:v2]', currentPrompt: 'Change it [mock:v2]', doneKey: '33d8d786349de4bc', ...now });
  const previous = firstInputs({ doneKey: '8e05e5aeb15fc3a6', ...before });
  const text = resume.composeResumedRequest({ taskExecutionId: 'odnext_b', promptBundle: { text: composeOdNext(current).bundle } }, { promptBundle: { text: composeOdNext(previous).bundle } });
  followCases.resumed.push({ name, current, previous, text });
}
transcriptOf('production done', [
  { id: 'u1', role: 'user', content: 'Make a gate log page [mock:ready]' },
  { id: 'a1', role: 'assistant', content: 'Plan: one page.\n', runId: 'run-1' },
  { id: 'a2', role: 'assistant', content: 'Drew the budget tracker as index.html.', runId: 'run-2', producedFiles: [{ name: 'index.html', path: 'index.html', size: 10, mtime: 1, kind: 'html', mime: 'text/html' }] },
  { id: 'u2', role: 'user', content: 'Change it [mock:v2]' },
], plainTask);
transcriptOf('cut at the latest run', [
  { id: 'u1', role: 'user', content: 'Make it' },
  { id: 'a1', role: 'assistant', content: 'Plan.', runId: 'run-1' },
  { id: 'a2', role: 'assistant', content: 'Built.', runId: 'run-2' },
  { id: 'u2', role: 'user', content: 'Later' },
  { id: 'a3', role: 'assistant', content: 'Later reply', runId: 'run-3' },
], { ...plainTask, inputStage: 'request', outcome: 'completed' });
transcriptOf('legacy blocks and CRLF', [
  { id: 'u1', role: 'user', content: 'Gate log\r\nplease ]]>' },
  { id: 'a1', role: 'assistant', content: 'Here.\n<open-design-runtime-state>{"x":1}</open-design-runtime-state>\nDone.', runId: 'run-2' },
], plainTask);
transcriptOf('no latest run', [
  { id: 'u1', role: 'user', content: 'One' },
  { id: 'a1', role: 'assistant', content: 'Two', runId: 'run-9' },
], plainTask);
hdb.close();
rmSync(handoffDir, { recursive: true, force: true });
const followAssetsText = JSON.stringify(followAssets, null, 1) + '\n';
const followGoldenText = JSON.stringify({ about: 'Written by tools/parity/prompt-golden.mjs from the compiled daemon (OD-B15): production turns, cold production bundles, follow-up bundles with a prior transcript, resumed deltas and hand-off transcripts. Bundle tails follow the prefix in golden/od_next.json.', ...followCases }) + '\n';
must(!followAssetsText.includes(root) && !followGoldenText.includes(root), 'no local path in the OD-B15 files');

const assetsText = JSON.stringify(assets, null, 1) + '\n';
const goldenText = JSON.stringify({ about: 'Written by tools/parity/prompt-golden.mjs from the compiled daemon (OD-B10).', cases, derivations, odCraft, craftResolves, craftLoads, signals, redactions, todoRecalls }) + '\n';
if (process.argv.includes('--write')) {
  writeFileSync(assetsPath, assetsText);
  writeFileSync(goldenPath, goldenText);
  writeFileSync(odNextAssetsPath, odNextAssetsText);
  writeFileSync(odNextGoldenPath, odNextGoldenText);
  writeFileSync(odNextTurnPath, odNextTurnText);
  writeFileSync(followAssetsPath, followAssetsText);
  writeFileSync(followGoldenPath, followGoldenText);
  console.log('prompt-golden: wrote ' + cases.length + ' cases, ' + signals.length + ' signal texts, ' + redactions.length + ' redactions, ' + Object.keys(assets).length + ' text pieces (system prompt ' + Buffer.byteLength(base) + ' bytes); OD Next: ' + realTurns.length + ' real turns, ' + odGoldenCases.length + ' cases (' + odGoldenCases.filter((c) => c.refused).length + ' refused by the daemon)');
  process.exit(0);
}
let same = 0;
for (const [path, text] of [[assetsPath, assetsText], [goldenPath, goldenText], [odNextAssetsPath, odNextAssetsText], [odNextGoldenPath, odNextGoldenText], [followAssetsPath, followAssetsText], [followGoldenPath, followGoldenText]]) {
  let now = '';
  try { now = readFileSync(path, 'utf8'); } catch {}
  if (now === text) same += 1; else console.log('differs from the daemon: ' + path);
}
console.log('prompt-golden: ' + cases.length + ' cases, ' + signals.length + ' signal texts, ' + redactions.length + ' redactions; OD Next: ' + realTurns.length + ' real turns equal to the glue, ' + odGoldenCases.length + ' cases (' + odGoldenCases.filter((c) => c.refused).length + ' refused by the daemon); OD-B15: ' + followCases.turns.length + ' production turns, ' + followCases.cold.length + ' cold bundles, ' + followCases.followUps.length + ' follow-up bundles, ' + followCases.resumed.length + ' resumed deltas (' + followCases.resumed.filter((c) => c.text === null).length + ' full bundles), ' + followCases.transcripts.length + ' transcripts; ' + same + '/6 files current');
process.exit(same === 6 ? 0 : 1);
