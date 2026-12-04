// OD-B10: the daemon's legacy prompt composer is the oracle for crates/spekin-server/src/runs/prompt.
// Needs the engine built (vendor/open-design/apps/daemon/dist, npm run app builds it).
//
// It writes two files from the compiled daemon:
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
//   node tools/parity/prompt-golden.mjs          check: exit 1 when either file is not what the daemon gives now
//   node tools/parity/prompt-golden.mjs --write  write them again
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

const SEP = '\n\n---\n\n';
// server.ts startChatRun, the legacy echo guard (not exported).
const ECHO_GUARD = '\n\n(Do not quote, restate, or echo the # Instructions block above in your reply. Begin your response with the answer to the # User request below.)';
const assetsPath = resolve(root, 'crates/spekin-server/src/runs/prompt/legacy.json');
const goldenPath = resolve(root, 'crates/spekin-server/src/runs/golden/prompt.json');
const must = (ok, what) => { if (!ok) throw new Error('prompt-golden: ' + what); };

/** composeDaemonSystemPrompt's inputs for a plain project, claude, design mode, no skill or design system. */
const system = (locale, userInstructions) => sys.composeSystemPrompt({
  agentId: 'claude',
  memoryBody: '',
  memoryHooks: { profile: true, rewrite: true, verify: true },
  locale: typeof locale === 'string' ? locale : undefined,
  sessionMode: 'design',
  streamFormat: 'claude-stream-json',
  userInstructions,
  freeformDeckSignal: false,
  mediaHintSignal: false,
  platformHintSignal: false,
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
const assets = {
  about: 'OpenDesign daemon prompt text (Apache-2.0, see NOTICE), written by tools/parity/prompt-golden.mjs from the compiled daemon. Do not edit by hand.',
  systemHead: base.slice(0, localeAt),
  localeBlock: template(localeBlock, 'zh-CN', 'Simplified Chinese'),
  systemMiddle: base.slice(localeAt, userAt),
  userInstructionsHead: withUser.slice(userAt, withUser.indexOf('SENTINEL-USER-TEXT')),
  systemTail: base.slice(userAt),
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
must(base === assets.systemHead + assets.systemMiddle + assets.systemTail, 'system prompt pieces');

// ---- cases: the daemon's functions, glued as startChatRun glues them for a plain run ----
function compose(input) {
  const daemonSystemPrompt = system(input.locale, input.userInstructions);
  const runtimeToolPrompt = srv.createAgentRuntimeToolPrompt(input.daemonUrl, input.toolToken ? { token: 'granted' } : null);
  const systemPrompt = undefined;
  const resuming = input.resume !== null;
  const stable = [daemonSystemPrompt, runtimeToolPrompt, systemPrompt].map((p) => (typeof p === 'string' ? p.trim() : '')).join(SEP);
  const currentStableHash = asr.hashStableInstructions(stable);
  const stored = resuming ? (input.resume.stored === 'same' ? currentStableHash : null) : null;
  const includeStable = asr.computeIncludeStable(resuming, stored, currentStableHash);
  const promptCache = pi.describeStablePromptCache({ isResuming: resuming, storedStablePromptHash: stored, currentStableHash, storedStableSections: null, currentStableSections: null });
  const hostProtocol = contracts.renderChatTurnHostProtocolInstructions(input.doneKey, 'ordinary', typeof input.locale === 'string' ? input.locale : undefined);
  const cwdHint = pi.formatDesignFilesWorkspaceHint(input.cwd, input.files, input.folders);
  const userRequestPrompt = srv.composeChatUserRequestForAgent(input.message, input.currentPrompt, { skipTranscript: resuming });
  const { composedPrompt, clientInstructionPrompt } = pi.composeChatAgentTextPayload({
    formOverride: '',
    daemonSystemPrompt: includeStable ? daemonSystemPrompt : '',
    runtimeToolPrompt: includeStable ? runtimeToolPrompt : '',
    researchCommandContract: '',
    runContextPrompt: '',
    connectedExternalMcpReference: '',
    browserUnavailableGuard: '',
    titleGenerationDirective: '',
    clientSystemPrompt: [hostProtocol.doneMarker, hostProtocol.nextSteps, hostProtocol.artifactFocus, includeStable ? systemPrompt : '']
      .map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean).join(SEP),
    cwdReference: cwdHint,
    linkedDirectoryReferences: '',
    echoGuard: ECHO_GUARD,
    requestOrStageText: userRequestPrompt,
    projectAttachmentReferences: '',
    commentAttachmentReferences: '',
    imageReferences: '',
    strategyInputStage: null,
  });
  const promptTelemetry = pt.buildPromptStackTelemetry({
    composedPrompt,
    sections: [
      { kind: 'formOverride', content: '' },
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
      { kind: 'attachments', content: '', metadata: [] },
      { kind: 'commentAttachments', content: '', metadata: [] },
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
const signalTexts = [
  'Make a gate log page', 'Make a pitch deck for the yard', 'slides', 'Slideshow!', 'PowerPoint', 'keynote-style', 'a carousel', '做一个幻灯片',
  'Add a logo image', 'a short video', 'voiceover please', 'icon set', '配图', 'An iOS app', 'Android app', 'responsive page', 'mobile app for the gate',
  'iPhone mockup', 'pixel 8 layout', '苹果 手机 应用', '手机端', 'desktop app', 'phone app that is responsive', 'superslides', 'decking', 'images_dir', 'émage', 'xios',
  '## user\nMake a deck\n## assistant\nHere are slides', '## assistant\nslides?\n## user\nno, a page', '[form answers — discovery]\n- Output (slides): a page',
  'Logo', 'résumé page', 'ſlides', 'ios', 'the deck_chair', 'Deck.', 'my-deck', 'pptx', 'mobile-first app',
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

const assetsText = JSON.stringify(assets, null, 1) + '\n';
const goldenText = JSON.stringify({ about: 'Written by tools/parity/prompt-golden.mjs from the compiled daemon (OD-B10).', cases, signals, redactions }) + '\n';
if (process.argv.includes('--write')) {
  writeFileSync(assetsPath, assetsText);
  writeFileSync(goldenPath, goldenText);
  console.log('prompt-golden: wrote ' + cases.length + ' cases, ' + signals.length + ' signal texts, ' + redactions.length + ' redactions, ' + Object.keys(assets).length + ' text pieces (system prompt ' + Buffer.byteLength(base) + ' bytes)');
  process.exit(0);
}
let same = 0;
for (const [path, text] of [[assetsPath, assetsText], [goldenPath, goldenText]]) {
  let now = '';
  try { now = readFileSync(path, 'utf8'); } catch {}
  if (now === text) same += 1; else console.log('differs from the daemon: ' + path);
}
console.log('prompt-golden: ' + cases.length + ' cases, ' + signals.length + ' signal texts, ' + redactions.length + ' redactions; ' + same + '/2 files current');
process.exit(same === 2 ? 0 : 1);
