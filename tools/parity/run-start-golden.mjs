// OD-B9 parity scenario: the same mock run started on OpenDesign's daemon and on Spekin's Rust server
// (SPEKIN_ENGINE_RUNS=rust), each on a fresh made-up data folder, then everything the run leaves is
// compared: the 202 answer, the SSE event stream, the run folder (events.jsonl, state.json), the
// status answer and the database rows of the turn. Only ids and times are normalised, and each
// normalisation is listed in NORMALISED below; what Rust does not write at parity yet is listed in
// EXCLUDED with the card that brings it. Needs the built engine (npm run app builds it) and cargo.
//
//   node tools/parity/run-start-golden.mjs            compare, exit 0 when equal
//   node tools/parity/run-start-golden.mjs --dump DIR also write both sides to DIR
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { serverEnv } from '../app/lib.mjs';
import { daemonEnv } from './daemon-env.mjs';
import { createAgentsFixture, fixtureEnv, linkNodeTools } from './fixture.mjs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const odDir = join(repo, 'vendor', 'open-design');
const mock = join(repo, 'tools', 'e2e', 'live', 'mock');
const contracts = await import(pathToFileURL(join(odDir, 'packages', 'contracts', 'dist', 'index.mjs')).href);
const { redactPromptText } = await import(pathToFileURL(join(odDir, 'apps', 'daemon', 'dist', 'prompt-telemetry.js')).href);
const dump = process.argv.includes('--dump') ? process.argv[process.argv.indexOf('--dump') + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

/**
 * The turns compared: a plain answer, one where the agent writes a file, and (OD-B10) the inputs a
 * plain turn's prompt reads: the UI locale, a model, files already in the project, the user-level
 * custom instructions of the app's settings.
 */
// OD-B21 (card A4): generated test content (a 4x3 PNG, a 2x2 PNG, a JPEG header named .png), a
// project's references and a comment as Spekin's frame edit sends it (apps/web/src/data/frame-edit.ts).
const GATE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGOQz++GIwacHAD78Q0tRBxDbQAAAABJRU5ErkJggg==';
const CRANE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64');
const JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');
const REF_FILES = {
  'references/gate-photo.png': { b64: GATE_PNG },
  'references/crane.png': { b64: CRANE_PNG },
  'notes/yard plan.txt': 'Meranti Yard, berth 4: two cranes on the night shift.\n',
  'gate-log.html': '<!doctype html><main><table class="crane"><tr><td>Crane</td><td>Bay</td></tr></table></main>\n',
};
const MERANTI_COMMENT = { id: 'c-1', order: 1, filePath: 'gate-log.html', elementId: 'crane-table', selector: 'main > table.crane', label: 'Crane table', comment: 'Make the crane column wider', currentText: 'Crane Bay', pagePosition: { x: 12, y: 80, width: 640, height: 220 }, htmlHint: '<table class="crane">' };

const SCENARIOS = [
  { name: 'answer', message: 'Show the notes of the gate log [mock:md]' },
  { name: 'write', message: 'Make a gate log page' },
  { name: 'locale', message: 'Show the notes of the gate log [mock:md]', body: { locale: 'zh-CN' } },
  { name: 'model', message: 'Show the notes of the gate log [mock:md]', body: { model: 'claude-sonnet-4-5', locale: 'en' } },
  {
    name: 'files',
    message: 'Show what the gate log holds [mock:md]',
    files: { 'gate-log.html': '<!doctype html><title>Gate log</title>', 'notes/tuesday.md': '# Tuesday\nTwo trucks in.\n', 'notes/empty.txt': '' },
  },
  {
    name: 'instructions',
    message: 'Show the notes of the gate log [mock:md]',
    body: { locale: 'fr' },
    appConfig: { customInstructions: '  Write for the Meranti Yard gate crew.\nKeep it short.  ' },
  },
  // OD-B11: the engine's OD Next rollout on (its default). Rust must leave the start to the daemon (the
  // run itself is not ported) in both modes, and the bundle the agent gets must be the Rust composer's.
  // OD-B13 (run card 4): turns in one conversation (agent_sessions and resume), a conversation the
  // daemon started that Rust continues, request dedupe, steering, and the resume guards.
  { name: 'two turns', turns: [{ message: 'Make a gate log page' }, { message: 'Change it [mock:v2]' }] },
  // The chat's own follow-up: the message is the transcript, the prompt the new words (as Spekin sends it).
  { name: 'chat follow-up', turns: [{ message: 'Make a gate log page' }, { message: 'Change it [mock:v2]', body: { message: '## user\nMake a gate log page\n\n## assistant\nDrew it.\n\n## user\nChange it [mock:v2]', priorTranscript: '## user\nMake a gate log page\n\n## assistant\nDrew it.' } }] },
  { name: 'daemon then rust', turns: [{ message: 'Make a gate log page', by: 'daemon' }, { message: 'Change it [mock:v2]' }] },
  { name: 'dedupe', turns: [{ message: 'Show the notes of the gate log [mock:md]', repeat: true }] },
  { name: 'steer', turns: [{ message: 'Wait for the steer [mock:steer]', steer: 'Also add a footer with the yard name' }] },
  { name: 'model changed', turns: [{ message: 'Show the notes of the gate log [mock:md]' }, { message: 'Show them again [mock:md]', body: { model: 'claude-sonnet-4-5' } }] },
  { name: 'instructions changed', turns: [{ message: 'Show the notes of the gate log [mock:md]' }, { message: 'Show them again [mock:md]', appConfig: { customInstructions: 'Keep the Meranti Yard colours.' } }] },
  { name: 'od-next', message: 'Show the notes of the gate log [mock:md]', rollout: 'active' },
  // OD-B14: an OD Next first turn that writes a file.
  { name: 'od-next write', message: 'Make a gate log page', rollout: 'active' },
  // OD-B14: a follow-up turn on an OD Next conversation Rust started stays the daemon's (run card 3f);
  // what the daemon writes for it must not depend on who ran the first turn.
  { name: 'od-next then daemon', rollout: 'active', turns: [{ message: 'Make a gate log page' }, { message: 'Change it [mock:v2]', by: 'daemon' }] },
  // OD-B15 (run cards 3f-1 to 3f-3): a plan reply with the production-ready marker and the production
  // run that follows it; a follow-up on it with the resumed delta (Rust after Rust); the same
  // follow-up after the daemon's marker turn and production run (Rust after the daemon).
  // OD-B16 (cards 4c, 4e): the deliverable syntax check ('write' above is the valid page), a page the
  // safe fixer repairs, one it refuses, a legacy run that writes files and shows no text.
  { name: 'syntax repaired', tree: true, message: 'Make a gate log page [mock:syntaxfix]' },
  { name: 'syntax refused', tree: true, message: 'Make a gate log page [mock:syntaxbad]' },
  { name: 'empty answer', tree: true, message: 'Make a gate log page [mock:quiet]' },
  { name: 'od-next syntax repaired', tree: true, message: 'Make a gate log page [mock:syntaxfix]', rollout: 'active' },
  { name: 'od-next marker', rollout: 'active', turns: [{ message: 'Make a gate log page [mock:ready]' }] },
  { name: 'od-next follow-up', rollout: 'active', turns: [{ message: 'Make a gate log page [mock:ready]' }, { message: 'Change it [mock:v2]' }] },
  { name: 'od-next after daemon', rollout: 'active', turns: [{ message: 'Make a gate log page [mock:ready]', by: 'daemon' }, { message: 'Change it [mock:v2]' }] },
  // OD-B17 (card 4d): a follow-up after a turn that declared a task list (TodoWrite, two steps open):
  // the recall in its request, Rust after Rust and Rust after the daemon.
  { name: 'task list', recall: 2, turns: [{ message: 'Make a gate log page [mock:todo]' }, { message: 'Change it [mock:v2]' }] },
  { name: 'task list after daemon', recall: 2, turns: [{ message: 'Make a gate log page [mock:todo]', by: 'daemon' }, { message: 'Change it [mock:v2]' }] },
  // OD-B17 (card 4e-2): a Task sub-agent; on the OD Next path its facts and the coverage, on the
  // legacy path its frames shown as the daemon shows them.
  { name: 'od-next task', tree: true, children: 1, message: 'Make a gate log page [mock:task]', rollout: 'active' },
  { name: 'task', message: 'Make a gate log page [mock:task]' },
  // OD-B18 (run card 2): failures, the watchdog, retries, a refused resume.
  { name: 'fail', message: 'Make a gate log page [mock:fail]' },
  { name: 'fail after write', tree: true, message: 'Make a gate log page [mock:failwrite]' },
  { name: 'crash', message: 'Make a gate log page [mock:crash]' },
  { name: 'stream error', message: 'Make a gate log page [mock:streamerror]' },
  { name: 'watchdog', message: 'Make a gate log page [mock:silent]', env: { OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS: '1500', OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS: '300' }, wait: 9000 },
  { name: 'retry', tree: true, message: 'Make a gate log page [mock:flaky]', wait: 4000 },
  // A stop while the agent talks (stdin closed, SIGTERM), and one the agent ignores (SIGKILL after
  // the cancel grace, OD_CHAT_RUN_CANCEL_GRACE_MS).
  { name: 'stop', tree: true, message: 'Make a gate log page [mock:stopwrite]', stopAfter: 2500 },
  // The talk is one line every 600 ms and the kill falls wherever that clock is, so one side can
  // still be writing a chunk the other has already closed. The close (SIGKILL) is the check.
  { name: 'stop ignored', message: 'Make a gate log page [mock:stubborn]', stopAfter: 2500, env: { OD_CHAT_RUN_CANCEL_GRACE_MS: '700' }, dropTalk: true },
  // The same on the OD Next path: a failure that is retried, and a stop.
  { name: 'od-next fail', message: 'Make a gate log page [mock:fail]', rollout: 'active' },
  { name: 'od-next stop', message: 'Make a gate log page [mock:silent]', rollout: 'active', stopAfter: 4500 },
  { name: 'od-next refused resume', rollout: 'active', turns: [{ message: 'Make a gate log page' }, { message: 'Change it [mock:noresume]' }] },
  // A hard stop of the server running the turn, and its next start (restart reconcile).
  { name: 'restart', message: 'Make a gate log page [mock:slow]', restartAfter: 2500 },
  { name: 'refused resume', turns: [{ message: 'Make a gate log page' }, { message: 'Change it [mock:noresume]' }] },
  // OD-B19 (card 2b): a run that fails after a tool call is continued in its native session with the
  // daemon's continuation prompt, on a first turn and on a resumed one, legacy and OD Next.
  { name: 'post-tool continue', tree: true, message: 'Make a gate log page [mock:posttool]', env: { OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS: '1500', OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS: '300' }, wait: 9000 },
  { name: 'post-tool continue resumed', tree: true, turns: [{ message: 'Make a gate log page [mock:md]' }, { message: 'Change it [mock:posttool]' }], env: { OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS: '1500', OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS: '300' }, wait: 9000 },
  // OD-B19 (run card 3c): the legacy composer's deck, media and platform blocks (signals latched on the
  // conversation), a follow-up that keeps the latched signals, form answers, personal memory, and (card
  // 2b) a continuation directive whose session cannot be resumed (the model changed).
  { name: 'deck turn', message: 'Make a three-slide deck for the Meranti Yard gate crew [mock:md]' },
  { name: 'media turn', message: 'Add the yard logo image to the gate log [mock:md]' },
  { name: 'platform turn', message: 'Make the gate log a mobile app for the iOS phone [mock:md]' },
  { name: 'latched follow-up', turns: [{ message: 'Make a poster for the gate log [mock:md]' }, { message: 'Change it [mock:v2]' }] },
  { name: 'form answers', turns: [{ message: 'Make a gate log page [mock:md]' }, { message: '[form answers — discovery]\n- Audience: gate crew\n- Tone: calm', body: { message: '## user\nMake a gate log page [mock:md]\n\n## assistant\nWhich crew?\n\n## user\n[form answers — discovery]\n- Audience: gate crew\n- Tone: calm', currentPrompt: '[form answers — discovery]\n- Audience: gate crew\n- Tone: calm' } }] },
  { name: 'memory', message: 'Show the notes of the gate log [mock:md]', dataFiles: { 'memory/MEMORY.md': '# Memory\n\nThe yard facts.\n\n- [Work profile](user_profile.md) — who I am\n- [Gate tone](feedback_gate_tone.md) — calm copy\n', 'memory/user_profile.md': '---\nname: Work profile\ndescription: who I am\ntype: profile\nsource: manual\n---\n\n- Role: Gate supervisor at Meranti Yard\n', 'memory/feedback_gate_tone.md': '---\nname: Gate tone\ndescription: calm copy\ntype: feedback\nsource: chat\n---\n\nKeep copy calm.\n' } },
  { name: 'mcp servers', tree: true, message: 'Make a gate log page [mock:md]', dataFiles: { 'mcp-config.json': JSON.stringify({ servers: [{ id: 'meranti-gate', transport: 'http', url: 'https://mcp.meranti-yard.example/mcp', label: 'Meranti Gate', headers: { 'X-Yard': 'gate' } }, { id: 'yard-files', command: 'node', args: ['yard.js'], env: { YARD: 'meranti' }, label: 'Yard files' }, { id: 'yard-off', transport: 'http', url: 'https://off.meranti-yard.example/', enabled: false }] }) } },
  { name: 'deck follow-up', turns: [{ message: 'Make a pitch deck for the gate log [mock:md]' }, { message: 'Change it [mock:v2]' }] },
  { name: 'design system', turns: [{ message: 'Make a gate log page [mock:md]', body: { systemPrompt: '## Design system: Meranti Yard\n\nUse the yard palette: deep green #1f4d3a, sand #e9dfc8. Headings in a condensed sans; body 16px.' } }, { message: 'Change it [mock:v2]', body: { systemPrompt: '## Design system: Meranti Yard\n\nUse the yard palette: deep green #1f4d3a, sand #e9dfc8. Headings in a condensed sans; body 16px.' } }] },
  { name: 'spekin design system', spekin: 'A gate log for the Meranti Yard', rollout: 'active', turns: [{ message: 'A gate log for the Meranti Yard [mock:ready]', body: { message: '## user\nA gate log for the Meranti Yard [mock:ready]', systemPrompt: '## Design system: Meranti Yard\n\nUse the yard palette: deep green #1f4d3a, sand #e9dfc8. Headings in a condensed sans; body 16px.' } }, { message: 'Change it [mock:v2]', body: { message: '## user\nA gate log for the Meranti Yard [mock:ready]\n\n## assistant\nDrew it.\n\n## user\nChange it [mock:v2]', priorTranscript: '## user\nA gate log for the Meranti Yard [mock:ready]\n\n## assistant\nDrew it.', systemPrompt: '## Design system: Meranti Yard\n\nUse the yard palette: deep green #1f4d3a, sand #e9dfc8. Headings in a condensed sans; body 16px.' } }] },
  { name: 'continuation', turns: [{ message: 'Make a gate log page' }, { message: 'Continue the interrupted turn [mock:md]', body: { resumeContinuation: true, model: 'claude-sonnet-4-5' } }] },
  // OD-B19: Spekin's own projects (metadata kind prototype, skipDiscoveryBrief, a pending prompt, the
  // engine's automatic example-web-prototype binding) on the OD Next path: a Home idea, a New project
  // that writes the page, and a chat follow-up in it, with the bodies Spekin's chat sends.
  { name: 'spekin home', spekin: 'A budget tracker for the Meranti Yard crew', message: 'A budget tracker for the Meranti Yard crew [mock:md]', body: { message: '## user\nA budget tracker for the Meranti Yard crew [mock:md]' }, rollout: 'active' },
  { name: 'spekin new project', tree: true, spekin: 'A gate log for the Meranti Yard', message: 'A gate log for the Meranti Yard', body: { message: '## user\nA gate log for the Meranti Yard' }, rollout: 'active' },
  { name: 'spekin follow-up', spekin: 'A gate log for the Meranti Yard', rollout: 'active', turns: [{ message: 'A gate log for the Meranti Yard [mock:ready]', body: { message: '## user\nA gate log for the Meranti Yard [mock:ready]' } }, { message: 'Change it [mock:v2]', body: { message: '## user\nA gate log for the Meranti Yard [mock:ready]\n\n## assistant\nDrew it.\n\n## user\nChange it [mock:v2]', priorTranscript: '## user\nA gate log for the Meranti Yard [mock:ready]\n\n## assistant\nDrew it.' } }] },
  { name: 'od-next post-tool continue', tree: true, message: 'Make a gate log page [mock:posttool]', rollout: 'active', env: { OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS: '4000', OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS: '300' }, wait: 15000 },
  {
    name: 'od-next settings',
    message: 'Show the gate log ]]> for Tuesday [mock:md]',
    body: { locale: 'zh-CN', model: 'claude-sonnet-4-5' },
    appConfig: { customInstructions: '  Write for the Meranti Yard gate crew.\nKeep it short.  ' },
    rollout: 'active',
  },
  // OD-B20 (run cards 3h, 3i): OD Next turns that name a deck (a project with no kind gets the
  // typography craft), media or a platform, a form's answers, personal memory and a connected external
  // MCP server; a deck turn that reaches production (the production run latches its own signals on
  // top), a follow-up that keeps the latched deck, and a Spekin project's deck turn (no craft for its
  // kind). A memory entry the daemon's guard refuses sends the turn to its legacy composer (its OD Next
  // preparation fails); Rust's dry compose refuses it, so it stays the daemon's (prompt-golden case
  // "memory with a checklist", refused by both).
  { name: 'od-next deck turn', message: 'Make a three-slide deck for the Meranti Yard gate crew [mock:md]', rollout: 'active' },
  { name: 'od-next media turn', message: 'Add the yard logo image to the gate log [mock:md]', rollout: 'active' },
  { name: 'od-next platform turn', message: 'Make the gate log a mobile app for the iOS phone [mock:md]', rollout: 'active' },
  { name: 'od-next form answers', rollout: 'active', turns: [{ message: 'Make a gate log page [mock:md]' }, { message: '[form answers — discovery]\n- Audience: gate crew\n- Tone: calm', body: { message: '## user\nMake a gate log page [mock:md]\n\n## assistant\nWhich crew?\n\n## user\n[form answers — discovery]\n- Audience: gate crew\n- Tone: calm', currentPrompt: '[form answers — discovery]\n- Audience: gate crew\n- Tone: calm' } }] },
  { name: 'od-next deck marker', rollout: 'active', turns: [{ message: 'Make a pitch deck for the gate log [mock:ready]' }] },
  { name: 'od-next deck follow-up', rollout: 'active', turns: [{ message: 'Make a pitch deck for the gate log [mock:ready]' }, { message: 'Change it [mock:v2]' }] },
  { name: 'od-next memory', message: 'Show the notes of the gate log [mock:md]', rollout: 'active', dataFiles: { 'memory/MEMORY.md': '# Memory\n\nThe yard facts.\n\n- [Work profile](user_profile.md) — who I am\n- [Gate tone](feedback_gate_tone.md) — calm copy\n', 'memory/user_profile.md': '---\nname: Work profile\ndescription: who I am\ntype: profile\nsource: manual\n---\n\n- Role: Gate supervisor at Meranti Yard\n', 'memory/feedback_gate_tone.md': '---\nname: Gate tone\ndescription: calm copy\ntype: feedback\nsource: chat\n---\n\nKeep copy calm.\n' } },
  { name: 'od-next mcp servers', tree: true, message: 'Make a gate log page [mock:md]', rollout: 'active', dataFiles: { 'mcp-config.json': JSON.stringify({ servers: [{ id: 'meranti-gate', transport: 'http', url: 'https://mcp.meranti-yard.example/mcp', label: 'Meranti Gate', headers: { 'X-Yard': 'gate' } }, { id: 'yard-files', command: 'node', args: ['yard.js'], env: { YARD: 'meranti' }, label: 'Yard files' }, { id: 'yard-off', transport: 'http', url: 'https://off.meranti-yard.example/', enabled: false }] }), 'mcp-tokens.json': JSON.stringify({ servers: { 'meranti-gate': { accessToken: 'meranti-access-1', tokenType: 'Bearer', savedAt: 1 } } }) } },
  { name: 'spekin deck', spekin: 'A pitch deck for the Meranti Yard crew', message: 'A pitch deck for the Meranti Yard crew [mock:md]', body: { message: '## user\nA pitch deck for the Meranti Yard crew [mock:md]' }, rollout: 'active' },
  // OD-B21 (card A4): Spekin's references (Learn style, Use references: `attachments`, project paths) and
  // comments (Edit element: `commentAttachments`). On OD Next the references are frozen into the task's
  // inputs (copies, SHA-256, the manifest; compared by digest and mode), stated in the bundle, and a
  // follow-up inherits them; on the legacy path they are listed after the request with the comments
  // block. A reference the daemon's freeze refuses (a symlink, a path outside the project, a file over
  // the cap, too many files) sends the turn to its legacy composer, so Rust leaves it to the daemon.
  { name: 'od-next image reference', rollout: 'active', files: REF_FILES, message: 'Use the gate photo as the style reference', body: { attachments: ['references/gate-photo.png'] } },
  { name: 'od-next comment', rollout: 'active', files: REF_FILES, message: 'Change the crane table in gate-log.html: make it wider', body: { commentAttachments: [MERANTI_COMMENT] } },
  { name: 'od-next a JPEG named .png', rollout: 'active', files: { 'references/lying.png': { b64: JPEG_B64 } }, message: 'Use this photo', body: { attachments: ['references/lying.png'] } },
  { name: 'od-next references follow-up', rollout: 'active', files: REF_FILES, turns: [
    { message: 'Match the gate photo and the yard plan', body: { attachments: ['references/gate-photo.png', 'notes/yard plan.txt'] } },
    { message: 'Change it [mock:v2]' },
    { message: 'Widen the crane table and use the crane photo [mock:v2]', body: { attachments: ['references/crane.png', 'references/gate-photo.png'], commentAttachments: [MERANTI_COMMENT] } },
  ] },
  { name: 'od-next symlink reference', rollout: 'active', files: { ...REF_FILES, 'link.png': { link: 'references/gate-photo.png' } }, message: 'Use this photo', body: { attachments: ['link.png'] }, refuses: 'freeze refuses', fallsBack: true },
  { name: 'od-next reference outside the project', rollout: 'active', files: REF_FILES, message: 'Use this photo', body: { attachments: ['../meranti-other/notes.txt'] }, refuses: 'freeze refuses', fallsBack: true },
  { name: 'od-next reference over the cap', rollout: 'active', files: { 'big.txt': { fill: 16 * 1024 * 1024 + 1 } }, message: 'Read the yard log', body: { attachments: ['big.txt'] }, refuses: 'freeze refuses', fallsBack: true },
  { name: 'od-next too many references', rollout: 'active', files: Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['bays/bay-' + i + '.txt', 'bay ' + i])), message: 'Read the bays', body: { attachments: Array.from({ length: 33 }, (_, i) => 'bays/bay-' + i + '.txt') }, refuses: 'freeze refuses', fallsBack: true },
  { name: 'od-next visual comment', rollout: 'active', files: REF_FILES, message: 'Fix the marked area', body: { commentAttachments: [{ ...MERANTI_COMMENT, selectionKind: 'visual', screenshotPath: '/tmp/meranti-mark.png' }] }, refuses: 'visual' },
  { name: 'image reference', files: { ...REF_FILES, 'link.png': { link: 'references/gate-photo.png' } }, message: 'Use the gate photo as the style reference', body: { attachments: ['references/gate-photo.png', 'references/missing.png', '../outside.txt', 'link.png'] } },
  { name: 'comment', files: REF_FILES, message: 'Change the crane table in gate-log.html: make it wider', body: { commentAttachments: [MERANTI_COMMENT, { ...MERANTI_COMMENT, id: 'c-2', order: 0, elementId: 'bay-list', selector: 'ul.bays', comment: '', style: { color: '#1f4d3a' } }] } },
  { name: 'references follow-up', files: REF_FILES, turns: [
    { message: 'Match the gate photo', body: { attachments: ['references/gate-photo.png'] } },
    { message: 'Widen the crane table [mock:v2]', body: { commentAttachments: [MERANTI_COMMENT] } },
  ] },
  // OD-B22: chat memory extraction (`chatExtractionEnabled`): pre-prompt heuristic + onboarding
  // form profile capture, plus post-run background LLM extraction and annotation distillation via
  // the local claude CLI (`--output-format text`). A custom extraction provider override stays the
  // daemon's. Applied via PATCH /api/memory/config after daemon boot (the daemon's one-time boot
  // cleanup forces chatExtractionEnabled off on a brand-new folder until the user opts in).
  { name: 'memory extraction legacy', memoryConfig: { enabled: true, chatExtractionEnabled: true }, message: 'Remember: always show Berth 4 totals [mock:mem]', expectMemory: ['feedback_always_show_berth_4_totals_mock_mem.md', 'project_meranti_berth_4_totals.md'] },
  { name: 'memory extraction od-next', rollout: 'active', memoryConfig: { enabled: true, chatExtractionEnabled: true }, turns: [
    { message: 'Remember: always show Berth 4 totals [mock:mem]', expectMemory: ['feedback_always_show_berth_4_totals_mock_mem.md', 'project_meranti_berth_4_totals.md'] },
    { message: 'Change it [mock:v2]' },
  ], expectMemory: ['feedback_always_show_berth_4_totals_mock_mem.md', 'project_meranti_berth_4_totals.md'] },
  { name: 'memory extraction form profile', memoryConfig: { enabled: true, chatExtractionEnabled: true }, message: '[form answers — discovery]\n- role: Senior yard planner [value: planner]\n- Primary audience: Harbour ops', expectMemory: ['user_profile.md'] },
  { name: 'memory extraction annotation distill', files: REF_FILES, memoryConfig: { enabled: true, chatExtractionEnabled: true }, message: 'Change the crane table in gate-log.html: make it wider', body: { commentAttachments: [MERANTI_COMMENT] }, expectMemory: ['feedback_wide_crane_tables.md'] },
  { name: 'memory extraction disabled', memoryConfig: { enabled: false, chatExtractionEnabled: true }, message: 'Remember: always show Berth 4 totals [mock:mem]', expectMemory: [] },
  { name: 'memory extraction custom provider', memoryConfig: { enabled: true, chatExtractionEnabled: true, extraction: { provider: 'openai', apiKey: 'test-meranti', baseUrl: 'http://127.0.0.1:9' } }, message: 'Show the gate log [mock:md]', refuses: 'custom memory extraction provider' },
];

/** What each side is allowed to differ in, and why. Ids and times only. */
const NORMALISED = [
  'run ids, session ids and any other UUID: numbered in order of first appearance on each side',
  'the run done key (16 hex): <key>',
  'sha256 handles of the session id: <sha256>',
  'the mock CLI message ids (msg_ + 24 hex): <msg>',
  'times in milliseconds since 1970 (numbers from 1e12): <time>',
  'ISO date-times inside text: <iso>',
  'durations measured on the clock (durationMs, elapsedMs, firstTokenMs, and the value of a status diagnostic named ...DurationMs): <ms>',
  'the made-up data folder path: <data>',
  'the agent process id (childPid, processGroupId in the status answer): <pid>',
  'OD Next task ids (odnext_ + 32 hex): <odnext>',
  'times in milliseconds inside JSON text, under a key ending in At (the applied snapshot a message keeps): <time>',
  'OD-B19: the same inside JSON text kept as a JSON string (a Spekin project\'s scenario binding, boundAt, in a stored OD Next bundle): <time>; and in the prompt records the project\'s own snapshot id and bind time: <project snapshot>, <bound at>',
  'OD-B12, the OD Next create Rust writes on its own data folder: the run done key inside the bundle text (<od-production-ready key="...">): <key>; the strategy task rows\' revision and display timing, which the agent start sets and a create does not, are compared in the replay and left out here',
  'the status answer is compared as JSON values, its key order not (as the OD-B8 parity gate reads answers); the run folder, events and rows keep the order compared',
  'OD-B13, the end of a run: file times in milliseconds inside JSON text (mtime, and createdAt in a pretty-printed version manifest): <time>; the project\'s files are listed as [path, text] pairs so the version ids in their names are numbered as ids',
  'OD-B16, the deliverable syntax check: its durations measured on the clock (keys ending in DurationMs: checkerDurationMs, repairDurationMs, safeFixProposalDurationMs, repairWindowDurationMs, repairToDeliveryDurationMs, repairToTerminalDurationMs): <ms>',
  'OD-B14, the end of an OD Next run: the span times inside a task run\'s display timing JSON ("start", "end"): <time>',
  'OD-B18, failures and retries: the random back-off of a retry (retry_delay_ms in run_retry_attempted): <ms>',
  'OD-B18, a restart cuts the run off: how many message event batches the stream had left unfolded at the kill (batches, tables.message_event_batches; 250 ms flushes, so the kill\'s timing): <batches>',
  'OD-B15, follow-up turns: run done keys inside text (key="...", "key is ..."): <key>; the production run\'s assistant message and client request ids (odnext_assistant_ + 32 hex, odnext_run_ + 40 hex, hashes of the task id): <odnext_assistant>, <odnext_run>',
];

/** What Rust does not write at parity yet, with the card that brings it (docs/handoff/real-app.md, OD-B9). */
const EXCLUDED = {
  state: {
    analyticsTelemetry: 'run card 6 (telemetry)',
    terminalLifecycle: 'run card 6 (telemetry)',
    producedFiles: 'run card 6 (the tool stream\'s file list, telemetry)',
    // OD-B18: written by the restart reconcile's local terminal finalizer (telemetry delivery).
    langfuseCompletedAt: 'run card 6 (telemetry)',
    telemetryDelivery: 'run card 6 (telemetry)',
  },
  start: { toolTokenExpiresAt: 'the tool token (the card after OD-B13: the tool endpoints in Rust)' },
  end: {},
  diagnostics: {},
  status: {
    terminalLifecycle: 'run card 6', analyticsTelemetry: 'run card 6',
  },
  // Measured from analyticsTelemetry, which comes with its card.
  statusDiagnostics: { timing: 'run card 6 (telemetry)' },
  messages: {},
  tables: {},
};

async function waitFor(url, child, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(url + ': the server exited ' + child.exitCode);
    try { if ((await fetch(url)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error(url + ' did not answer');
}

function serverBin() {
  if (process.env.SPEKIN_SERVER_BIN) return process.env.SPEKIN_SERVER_BIN;
  const built = spawnSync('cargo', ['build', '-p', 'spekin-server'], { cwd: repo, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('cargo build failed');
  const meta = spawnSync('cargo', ['metadata', '--format-version=1', '--no-deps'], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return join(JSON.parse(meta.stdout).target_directory, 'debug', 'spekin-server');
}

/** Run one turn on a fresh data folder, started by the daemon or by Rust, and keep what it left. */
async function scenario(engine, sc, server, ports) {
  const message = sc.message;
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-odb9-')));
  linkNodeTools(root);
  const data = join(root, 'data');
  const base = fixtureEnv(root);
  // OD-B11: an explicit rollout reaches both servers (tools/app/lib.mjs), as in the app.
  // OD-B12: an OD Next turn is held after the agent got its prompt, so the create can be read while the run works.
  const env = { ...base, PATH: mock + delimiter + base.PATH, ...(sc.rollout ? { OD_NEXT_STRATEGY_ROLLOUT: sc.rollout, SPEKIN_MOCK_HOLD_MS: '3000' } : { OD_NEXT_STRATEGY_ROLLOUT: 'off' }), ...sc.env };
  const cfg = { root: repo, odDir, data, odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), cloud: false, ...ports, engineRoutes: 'rust', engineRuns: 'rust' };
  // OD-B10: the app's settings the prompt reads (user-level custom instructions).
  if (sc.appConfig) {
    mkdirSync(join(data, 'od'), { recursive: true });
    writeFileSync(join(data, 'od', 'app-config.json'), JSON.stringify(sc.appConfig));
  }
  // OD-B19: files in the engine's data folder (personal memory, the MCP configuration).
  for (const [path, text] of Object.entries(sc.dataFiles ?? {})) {
    mkdirSync(dirname(join(data, 'od', path)), { recursive: true });
    writeFileSync(join(data, 'od', path), text);
  }
  const OD = 'http://127.0.0.1:' + cfg.odPort;
  const API = 'http://127.0.0.1:' + cfg.apiPort;
  const startDaemon = () => spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(cfg.odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg), stdio: ['ignore', 'ignore', 'inherit'] });
  const odStartedAt = Date.now();
  // OD-B14/OD-B15 (card 3g): Rust takes the starts the OD Next rollout takes, by default.
  const startServer = () => spawn(server, [], { cwd: repo, env: serverEnv({ ...env, SPEKIN_RUNS_PROMPT_TOOL_TOKEN: 'claim' }, cfg, odStartedAt), stdio: ['ignore', 'ignore', 'inherit'] });
  const children = [startDaemon()];
  try {
    await waitFor(OD + '/api/health', children[0], 90_000);
    if (sc.memoryConfig) {
      const r = await fetch(OD + '/api/memory/config', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sc.memoryConfig) });
      if (!r.ok) throw new Error('memory config patch: ' + r.status + ' ' + await r.text());
    }
    if (engine === 'rust') {
      children.push(startServer());
      await waitFor(API + '/api/health', children[1], 30_000);
    }
    const call = async (url, body) => {
      const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, type: r.headers.get('content-type'), engine: r.headers.get('x-spekin-engine'), text: await r.text() };
    };
    const id = 'meranti-gate';
    // OD-B19: `spekin` makes the project as Spekin's Home and New project do (apps/web/src/data/od.ts).
    const made = await call(OD + '/api/projects', { id, conversationId: id + '-chat', name: 'Meranti gate log', ...(sc.spekin ? { pendingPrompt: sc.spekin, metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } : {}) });
    if (made.status >= 300) throw new Error('project: ' + made.status + ' ' + made.text);
    writeProjectFiles(join(data, 'od', 'projects', id), sc.files);
    if (sc.turns) return await turnsScenario({ engine, sc, data, id, call, OD, API });
    const key = id + '-turn-1';
    const body = { agentId: 'claude', projectId: id, conversationId: id + '-chat', message, currentPrompt: message, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design', skillId: null, designSystemId: null, attachments: [], commentAttachments: [], model: null, ...sc.body };
    // OD-B14: Rust takes OD Next first turns too (run cards 3d and 3e). OD-B19: a scenario with
    // `refuses` proves Rust hands the turn to the daemon, for the reason it names.
    if (engine === 'rust' && sc.refuses) {
      const served = JSON.parse((await call(API + '/od/api/spekin/served-run-start', body)).text);
      if (served.served !== false || !String(served.reason).includes(sc.refuses)) throw new Error('Rust should refuse the turn (' + sc.refuses + '): ' + JSON.stringify(served));
    }
    const rustTakes = engine === 'rust' && !sc.refuses;
    const at = rustTakes ? API + '/od/api' : OD + '/api';
    if (rustTakes) {
      const served = JSON.parse((await call(API + '/od/api/spekin/served-run-start', body)).text);
      if (served.served !== true) throw new Error('Rust did not take the turn: ' + served.reason);
    }
    const started = await call(at + '/runs', body);
    const runId = JSON.parse(started.text).runId;
    if (!runId) throw new Error(engine + ' start: ' + started.status + ' ' + started.text);
    let create = null;
    // A turn Rust refuses is the daemon's on both sides. Replaying its create would ask Rust to
    // compose a turn it leaves to the daemon (a visual comment).
    if (odNextOf(sc) && !sc.refuses) {
      await sleep(1500);
      create = readCreate(data, id, JSON.parse(started.text), runId);
      create.body = body;
      create.env = env;
      create.replayed = replayCreate({ engine, data, create, runId }, server, ports);
    }
    // OD-B18: the server that runs the turn stops hard while the agent works (the daemon on its side,
    // the Rust server on Rust's) and starts again; what the start settles is compared.
    if (sc.restartAfter) {
      await sleep(sc.restartAfter);
      const i = engine === 'rust' ? 1 : 0;
      const gone = new Promise((resolve) => children[i].once('exit', resolve));
      children[i].kill('SIGKILL');
      await gone;
      children[i] = engine === 'rust' ? startServer() : startDaemon();
      await waitFor((engine === 'rust' ? API : OD) + '/api/health', children[i], 90_000);
    }
    // OD-B18: a stop while the agent works; its answer is compared too.
    let stop;
    if (sc.stopAfter) {
      await sleep(sc.stopAfter);
      const r = await call(at + '/runs/' + runId + '/cancel', {});
      stop = { status: r.status, body: JSON.parse(r.text) };
    }
    const sse = await call(at + '/runs/' + runId + '/events');
    await sleep(1500);
    const status = await call(at + '/runs/' + runId);
    const db = new DatabaseSync(join(data, 'od', 'app.sqlite'));
    const rows = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
    const tables = Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => [t.name, rows('SELECT COUNT(*) AS n FROM "' + t.name + '"')[0].n]));
    const out = {
      engine,
      started: { status: started.status, type: started.type, body: JSON.parse(started.text) },
      startedBy: started.engine ?? 'daemon',
      sse: { type: sse.type, frames: frames(sse.text) },
      status: JSON.parse(status.text),
      journal: readFileSync(join(data, 'od', 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
      state: JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8')),
      runFiles: readdirSync(join(data, 'od', 'runs', runId)).sort(),
      // The prompt the mock claude received (tools/e2e/live/mock/claude.mjs writes it to .mock/ in the project folder).
      prompts: mockPrompts(join(data, 'od', 'projects', id)),
      messages: rows("SELECT * FROM messages ORDER BY position").map((m) => ({ ...m, events_json: JSON.parse(m.events_json ?? 'null') })),
      submissions: rows('SELECT * FROM project_user_submissions'),
      batches: rows('SELECT COUNT(*) AS n FROM message_event_batches')[0].n,
      conversation: rows("SELECT * FROM conversations WHERE id = 'meranti-gate-chat'"),
      project: rows("SELECT id, last_user_query_at, updated_at FROM projects WHERE id = 'meranti-gate'"),
      // OD-B19: the project's metadata (a Spekin project's binding), which an OD Next bundle states.
      projectMetadata: rows("SELECT metadata_json FROM projects WHERE id = 'meranti-gate'")[0]?.metadata_json ?? null,
      tables,
      data,
      odNext: odNextOf(sc) ? rows('SELECT snapshot_id FROM strategy_task_executions') : null,
      // OD-B14 (run card 3e): the strategy rows at the end of the run: settlement, revision, timing, write evidence.
      strategyRows: odNextOf(sc) ? strategyRows(db) : undefined,
      // OD-B16: the project's files after the run (the safe fixer's repair), for the syntax scenarios.
      projectFiles: sc.tree ? Object.entries(projectTree(join(data, 'od', 'projects', id))) : undefined,
      create,
      stop,
      // OD-B18: after a hard stop, the events the stream had kept in batches (joined in order,
      // adjacent text folded), whatever the flushes' grouping was.
      batchEvents: sc.restartAfter ? foldText(rows('SELECT message_id, events_json FROM message_event_batches ORDER BY id').flatMap((b) => JSON.parse(b.events_json).map((e) => ({ message: b.message_id, ...e })))) : undefined,
      // OD-B20: the engine data folder the Rust composer derives the turn's memory, craft and MCP
      // servers from (the database and settings, without projects and runs), kept past this folder.
      odDataCopy: odNextOf(sc) && !sc.refuses ? copyEngineData(join(data, 'od')) : null,
      // OD-B21 (card A4): the bundle's two fact slots, from this side's frozen manifest.
      taskFacts: odNextOf(sc) ? taskFacts(join(data, 'od'), rows('SELECT task_execution_id FROM strategy_task_executions')) : null,
      // OD-B22: `<data>/memory/*.md` and `MEMORY.md` after background extraction settles.
      memoryFiles: sc.expectMemory ? await waitMemory(join(data, 'od'), sc.expectMemory) : undefined,
    };
    db.close();
    return out;
  } finally {
    for (const child of children.reverse()) child.kill('SIGKILL');
    await sleep(200);
    // A held mock claude (SPEKIN_MOCK_HOLD_MS) may still write its prompt while the folder goes.
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      // A folder that cannot go is left (and said), so it never hides the scenario's own error.
      console.warn('left ' + root + ' (' + error.code + ')');
    }
  }
}

/**
 * OD-B12: what an OD Next create wrote, read while the run is held (the daemon's) or after Rust wrote
 * it (`answer` is the 202 answer, or the Rust create's): the applied snapshot, the strategy task,
 * its run, its frozen skills, the devloop rows, the user message's snapshot copy, the run state's OD
 * Next fields, the frozen task inputs and the staged device shells (text and modes), and the
 * pipeline frames of the run journal.
 */
function readCreate(data, id, answer, runId) {
  const od = join(data, 'od');
  const db = new DatabaseSync(join(od, 'app.sqlite'));
  const all = (t) => db.prepare('SELECT * FROM "' + t + '"').all().map((r) => ({ ...r }));
  const rows = Object.fromEntries(CREATE_TABLES.map((t) => [t, all(t)]));
  // OD-B19: a Spekin project's own pinned snapshot (example-web-prototype, made with the project) is
  // not the create's; it is compared with the rest of the tables at the end of the run.
  const pin = db.prepare('SELECT applied_plugin_snapshot_id AS id FROM projects WHERE id = ?').get(id)?.id ?? null;
  rows.applied_plugin_snapshots = rows.applied_plugin_snapshots.filter((r) => r.id !== pin);
  const message = db.prepare("SELECT applied_plugin_snapshot_json AS j FROM messages WHERE role = 'user'").get()?.j ?? null;
  db.close();
  const task = rows.strategy_task_executions[0];
  const mode = (p) => (statSync(p).mode & 0o777).toString(8);
  const files = {};
  const inputs = join(od, 'od-next-task-inputs', task.task_execution_id);
  files['od-next-task-inputs/' + task.task_execution_id + '/'] = mode(inputs);
  files['od-next-task-inputs/' + task.task_execution_id + '/attachments/'] = mode(join(inputs, 'attachments'));
  files['od-next-task-inputs/' + task.task_execution_id + '/manifest.json'] = readFileSync(join(inputs, 'manifest.json'), 'utf8');
  files['od-next-task-inputs/' + task.task_execution_id + '/manifest.json mode'] = mode(join(inputs, 'manifest.json'));
  // OD-B21 (card A4): the frozen copies of the turn's references, by their SHA-256, and their modes.
  for (const name of readdirSync(join(inputs, 'attachments')).sort()) {
    const p = join(inputs, 'attachments', name);
    files['od-next-task-inputs/' + task.task_execution_id + '/attachments/' + name] = createHash('sha256').update(readFileSync(p)).digest('hex');
    files['od-next-task-inputs/' + task.task_execution_id + '/attachments/' + name + ' mode'] = mode(p);
  }
  const shells = join(od, 'projects', id, '.od-frames');
  for (const name of readdirSync(shells).sort()) files['projects/' + id + '/.od-frames/' + name] = readFileSync(join(shells, name), 'utf8');
  let state = null;
  let frames = [];
  if (runId) {
    const s = JSON.parse(readFileSync(join(od, 'runs', runId, 'state.json'), 'utf8'));
    state = { appliedPluginSnapshotId: s.appliedPluginSnapshotId, strategyRolloutDecision: s.strategyRolloutDecision, odNextTaskInputSnapshot: s.odNextTaskInputSnapshot };
    frames = readFileSync(join(od, 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      .filter((e) => e.event.startsWith('pipeline_stage_')).map(({ event, data: d, timestamp }) => ({ event, data: d, timestamp }));
  }
  const pick = (o) => o && { appliedPluginSnapshotId: o.appliedPluginSnapshotId, pluginId: o.pluginId, taskExecutionId: o.taskExecutionId, strategyTask: o.strategyTask };
  return { answer: pick(answer), state, message, rows, files, frames };
}

/** OD-B14: the OD Next tables after the run, bundle texts with their done key as <key>. */
function strategyRows(db) {
  // The marker is also kept inside JSON text (resume_final_text_json), its quotes escaped.
  const keyed = (s) => typeof s === 'string' ? s.replace(/<od-production-ready key=(\\?")[0-9a-f]{16}\1 \/>/g, '<od-production-ready key=$1<key>$1 />') : s;
  const out = {};
  for (const t of [...CREATE_TABLES, 'strategy_task_run_write_evidence', 'strategy_task_intent_resolution']) {
    out[t] = db.prepare('SELECT * FROM "' + t + '"').all().map((r) => Object.fromEntries(Object.entries({ ...r }).map(([k, v]) => [k, keyed(v)])));
  }
  return out;
}

const CREATE_TABLES = ['applied_plugin_snapshots', 'strategy_task_executions', 'strategy_task_runs', 'strategy_task_frozen_skill_packages', 'run_devloop_iterations'];
/** What the agent start (not the create) sets on the create's rows: compared in the replay only. */
const AT_AGENT_START = { strategy_task_executions: ['revision'], strategy_task_runs: ['display_timing_json'] };

/** The Rust create (spekin-od-next-create) of a turn: given minted ids and times it replays, else it mints. */
function rustCreateBin(server, input, env) {
  const ran = spawnSync(join(dirname(server), 'spekin-od-next-create'), [], { input: JSON.stringify(input), encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  if (ran.status !== 0) throw new Error('spekin-od-next-create: ' + ran.stderr);
  const out = JSON.parse(ran.stdout);
  if (out.refused) throw new Error('the Rust OD Next create refused the turn: ' + out.refused);
  return out;
}

/**
 * OD-B12: the Rust create replayed with the ids and times of a create the daemon made (one side of
 * a scenario, read while its run is held): every row, file, frame and field it computes must equal
 * what the daemon wrote, byte for byte, but for what the agent start sets (AT_AGENT_START). Returns
 * the number of values compared.
 */
function replayCreate(side, server, ports) {
  const c = side.create;
  const task = c.rows.strategy_task_executions[0];
  const doneKey = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(task.prompt_bundle_text)?.[1];
  const stage = (r, kind) => c.frames.find((f) => f.event === kind && f.data.stageId === r.stage_id)?.data;
  const minted = {
    runId: side.runId, snapshotId: c.answer.appliedPluginSnapshotId, taskExecutionId: c.answer.taskExecutionId, doneKey,
    appliedAt: c.rows.applied_plugin_snapshots[0].applied_at, createdAt: task.created_at, observedAt: c.answer.strategyTask.display.observedAt,
    stages: c.rows.run_devloop_iterations.map((r) => ({ rowId: r.id, startedAt: stage(r, 'pipeline_stage_started').startedAt, endedAt: r.ended_at, completedAt: stage(r, 'pipeline_stage_completed').completedAt, startedStamp: c.frames.find((f) => f.event === 'pipeline_stage_started' && f.data.stageId === r.stage_id)?.timestamp, completedStamp: c.frames.find((f) => f.event === 'pipeline_stage_completed' && f.data.stageId === r.stage_id)?.timestamp })),
  };
  const rust = rustCreateBin(server, { odRoot: odDir, odData: join(side.data, 'od'), daemonUrl: 'http://127.0.0.1:' + ports.odPort, body: c.body, minted }, c.env);
  const diffs = [];
  let compared = 0;
  const same = (path, a, b) => { compared++; if (JSON.stringify(a) !== JSON.stringify(b)) { const x = JSON.stringify(a) ?? '', y = JSON.stringify(b) ?? ''; let i = 0; while (x[i] === y[i]) i++; diffs.push(path + ' @' + i + ': daemon ' + x.slice(Math.max(0, i - 150), i + 150) + ' | rust ' + y.slice(Math.max(0, i - 150), i + 150)); } };
  for (const t of CREATE_TABLES) {
    same(t + ' rows', c.rows[t].length, rust.rows[t].length);
    c.rows[t].forEach((row, i) => {
      same(t + ' columns', Object.keys(row), Object.keys(rust.rows[t][i] ?? {}));
      for (const [k, v] of Object.entries(row)) if (!AT_AGENT_START[t]?.includes(k)) same(t + '.' + k, v, rust.rows[t][i]?.[k]);
    });
  }
  same('messages.applied_plugin_snapshot_json', c.message, rust.messageAppliedPluginSnapshotJson);
  same('202 answer', c.answer, rust.answer);
  same('state.json', c.state, rust.state);
  same('pipeline frames', c.frames, rust.frames);
  for (const [p, text] of Object.entries(c.files)) if (!p.endsWith('/') && !p.endsWith(' mode')) same(p, text, rust.files[p]);
  same('files', Object.keys(c.files).filter((p) => !p.endsWith('/') && !p.endsWith(' mode')).sort(), Object.keys(rust.files).sort());
  if (diffs.length) throw new Error(side.engine + ': the Rust OD Next create is not the daemon\'s:\n  ' + diffs.slice(0, 20).join('\n  '));
  delete c.body;
  delete c.env;
  return compared;
}

/**
 * OD-B12: Rust writes an OD Next create on its own fresh data folder (the project made by the daemon,
 * which is then stopped), and what it wrote is read back as the daemon's create is.
 */
async function rustWrittenCreate(sc, server, ports) {
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-odb12-')));
  linkNodeTools(root);
  const data = join(root, 'data');
  const base = fixtureEnv(root);
  const env = { ...base, PATH: mock + delimiter + base.PATH, OD_NEXT_STRATEGY_ROLLOUT: sc.rollout };
  const cfg = { root: repo, odDir, data, odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), cloud: false, ...ports, engineRoutes: 'rust', engineRuns: 'rust' };
  if (sc.appConfig) {
    mkdirSync(join(data, 'od'), { recursive: true });
    writeFileSync(join(data, 'od', 'app-config.json'), JSON.stringify(sc.appConfig));
  }
  // OD-B19: files in the engine's data folder (personal memory, the MCP configuration).
  for (const [path, text] of Object.entries(sc.dataFiles ?? {})) {
    mkdirSync(dirname(join(data, 'od', path)), { recursive: true });
    writeFileSync(join(data, 'od', path), text);
  }
  const OD = 'http://127.0.0.1:' + cfg.odPort;
  const daemon = spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(cfg.odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg), stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await waitFor(OD + '/api/health', daemon, 90_000);
    const id = 'meranti-gate';
    const made = await fetch(OD + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, conversationId: id + '-chat', name: 'Meranti gate log', ...(sc.spekin ? { pendingPrompt: sc.spekin, metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } : {}) }) });
    if (made.status >= 300) throw new Error('project: ' + made.status);
    writeProjectFiles(join(data, 'od', 'projects', id), sc.files);
  } finally {
    daemon.kill('SIGKILL');
    await sleep(300);
  }
  try {
    const key = 'meranti-gate-turn-1';
    const body = { agentId: 'claude', projectId: 'meranti-gate', conversationId: 'meranti-gate-chat', message: sc.message, currentPrompt: sc.message, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design', skillId: null, designSystemId: null, attachments: [], commentAttachments: [], model: null, ...sc.body };
    const rust = rustCreateBin(server, { odRoot: odDir, odData: join(data, 'od'), daemonUrl: OD, body, write: true }, env);
    const written = readCreate(data, 'meranti-gate', rust.answer, null);
    // No run exists on Rust's side (the start is not routed): the run's fields and frames are the create's answer.
    written.state = rust.state;
    written.message = rust.messageAppliedPluginSnapshotJson;
    written.frames = rust.frames;
    written.data = data;
    return written;
  } finally {
    // A held mock claude (SPEKIN_MOCK_HOLD_MS) may still write its prompt while the folder goes.
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      // A folder that cannot go is left (and said), so it never hides the scenario's own error.
      console.warn('left ' + root + ' (' + error.code + ')');
    }
  }
}

/** The prompt files the mock claude wrote in the project folder, oldest first. */
/** OD-B13: the files the mock claude keeps in .mock/ (prompts and steers), by name. */
/** OD-B13: every file under a project folder but the mock's own (.mock), with its text. */
function projectTree(dir, rel = '') {
  let names = [];
  try { names = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return {}; }
  const out = {};
  for (const e of names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (r === '.mock') continue;
    if (e.isDirectory()) Object.assign(out, projectTree(dir, r));
    else out[r] = readFileSync(join(dir, r), 'utf8');
  }
  return out;
}

function mockFiles(dir) {
  try { return readdirSync(join(dir, '.mock')).sort(); } catch { return []; }
}

/**
 * OD-B13: several turns in one conversation, each started by the daemon or (engine 'rust', unless the
 * turn says by: 'daemon') by Rust; a turn may be steered while it works, or sent again with the same
 * clientRequestId (the same body, then a different one). Everything each turn leaves is kept, then
 * the conversation's rows, its agent session and the project's files.
 */
async function turnsScenario({ engine, sc, data, id, call, OD, API }) {
  const project = join(data, 'od', 'projects', id);
  const out = { engine, startedBy: 'rust', turns: [] };
  const answer = (r) => ({ status: r.status, engine: r.engine ?? 'daemon', body: JSON.parse(r.text) });
  for (const [i, t] of sc.turns.entries()) {
    if (t.appConfig) writeFileSync(join(data, 'od', 'app-config.json'), JSON.stringify(t.appConfig));
    const key = id + '-turn-' + (i + 1);
    const body = { agentId: 'claude', projectId: id, conversationId: id + '-chat', message: t.message, currentPrompt: t.message, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design', skillId: null, designSystemId: null, attachments: [], commentAttachments: [], model: null, ...t.body };
    const rustTakes = engine === 'rust' && t.by !== 'daemon';
    const at = rustTakes ? API + '/od/api' : OD + '/api';
    if (rustTakes) {
      const served = JSON.parse((await call(API + '/od/api/spekin/served-run-start', body)).text);
      if (served.served !== true) throw new Error('Rust did not take turn ' + (i + 1) + ': ' + served.reason);
    }
    const before = new Set(mockFiles(project));
    const started = await call(at + '/runs', body);
    const runId = JSON.parse(started.text).runId;
    if (!runId) throw new Error(engine + ' start ' + (i + 1) + ': ' + started.status + ' ' + started.text);
    const turn = { started: { status: started.status, type: started.type, body: JSON.parse(started.text) } };
    const by = [started.engine ?? 'daemon'];
    if (t.steer !== undefined) {
      await sleep(2000);
      turn.steerEmpty = answer(await call(at + '/runs/' + runId + '/steer', { text: '   ' }));
      turn.steer = answer(await call(at + '/runs/' + runId + '/steer', { text: t.steer }));
    }
    const sse = await call(at + '/runs/' + runId + '/events');
    await sleep(1500);
    if (t.expectMemory) await waitMemory(join(data, 'od'), t.expectMemory);
    // OD-B15 (run card 3f-1): a reply with the production-ready marker hands the task on to a
    // production run the same server starts; its end event names it (strategyTask.nextRunId).
    const nextRunId = frames(sse.text).find((f) => f.event === 'end')?.data?.strategyTask?.nextRunId;
    let production = null;
    if (nextRunId) {
      const psse = await call(at + '/runs/' + nextRunId + '/events');
      await sleep(1500);
      const pstatus = await call(at + '/runs/' + nextRunId);
      production = {
        sse: { type: psse.type, frames: frames(psse.text) },
        status: JSON.parse(pstatus.text),
        journal: readFileSync(join(data, 'od', 'runs', nextRunId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
        state: JSON.parse(readFileSync(join(data, 'od', 'runs', nextRunId, 'state.json'), 'utf8')),
        runFiles: readdirSync(join(data, 'od', 'runs', nextRunId)).sort(),
      };
    }
    if (t.steer !== undefined) turn.steerLate = answer(await call(at + '/runs/' + runId + '/steer', { text: 'too late' }));
    if (t.repeat) {
      turn.repeat = answer(await call(at + '/runs', body));
      turn.conflict = answer(await call(at + '/runs', { ...body, message: body.message + ' again', currentPrompt: body.currentPrompt + ' again' }));
    }
    for (const k of ['steer', 'steerEmpty', 'steerLate', 'repeat', 'conflict']) if (turn[k]) { by.push(turn[k].engine); delete turn[k].engine; }
    if (by.some((e) => e !== (rustTakes ? 'rust' : 'daemon'))) out.startedBy = 'mixed: turn ' + (i + 1) + ' ' + by.join(',');
    const status = await call(at + '/runs/' + runId);
    const fresh = mockFiles(project).filter((n) => !before.has(n));
    Object.assign(turn, {
      sse: { type: sse.type, frames: frames(sse.text) },
      status: JSON.parse(status.text),
      journal: readFileSync(join(data, 'od', 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
      state: JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8')),
      runFiles: readdirSync(join(data, 'od', 'runs', runId)).sort(),
      prompts: fresh.filter((n) => n.startsWith('prompt-')).map((n) => readFileSync(join(project, '.mock', n), 'utf8')),
      steered: fresh.filter((n) => n.startsWith('steer-')).map((n) => readFileSync(join(project, '.mock', n), 'utf8')),
    });
    if (production) {
      // The mock keeps one prompt a run, named by time: the request turn's, then the production run's.
      production.prompts = turn.prompts.slice(1);
      turn.prompts = turn.prompts.slice(0, 1);
      turn.production = production;
    }
    out.turns.push(turn);
  }
  const db = new DatabaseSync(join(data, 'od', 'app.sqlite'));
  const rows = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
  Object.assign(out, {
    messages: rows('SELECT * FROM messages ORDER BY position').map((m) => ({ ...m, events_json: JSON.parse(m.events_json ?? 'null') })),
    submissions: rows('SELECT * FROM project_user_submissions ORDER BY accepted_at, id'),
    sessions: rows('SELECT * FROM agent_sessions'),
    batches: rows('SELECT COUNT(*) AS n FROM message_event_batches')[0].n,
    conversation: rows("SELECT * FROM conversations WHERE id = 'meranti-gate-chat'"),
    project: rows("SELECT id, last_user_query_at, updated_at FROM projects WHERE id = 'meranti-gate'"),
    tables: Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => [t.name, rows('SELECT COUNT(*) AS n FROM "' + t.name + '"')[0].n])),
    // OD-B13: the end of a run: its chat artifact rows and what it left in the project folder
    // (the pages, their inferred sidecars, the AI versions under .file-versions).
    artifacts: Object.fromEntries(['message_artifacts', 'workspace_artifacts', 'chat_artifact_snapshots', 'chat_artifact_blobs'].map((t) => [t, rows('SELECT * FROM ' + t + ' ORDER BY rowid')])),
    projectFiles: Object.entries(projectTree(project)),
    // OD-B14: the OD Next tasks of the conversation, at the end.
    strategyRows: sc.rollout ? strategyRows(db) : undefined,
    // OD-B22: `<data>/memory/*.md` and `MEMORY.md` after background extraction settles.
    memoryFiles: sc.expectMemory ? await waitMemory(join(data, 'od'), sc.expectMemory) : undefined,
    data,
  });
  db.close();
  return out;
}

/** OD-B22: wait for background post-run memory extraction files to settle, then snapshot every `.md`. */
async function waitMemory(odData, expected) {
  const dir = join(odData, 'memory');
  const readAll = () => {
    let names;
    try { names = readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch { return {}; }
    return Object.fromEntries(names.map((n) => [n, readFileSync(join(dir, n), 'utf8')]));
  };
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const snap = readAll();
    if (expected.length === 0) {
      await sleep(600);
      const after = readAll();
      if (Object.keys(after).length > 0) throw new Error('expected no memory files, found: ' + Object.keys(after).join(', '));
      return after;
    }
    if (expected.every((f) => f in snap) && 'MEMORY.md' in snap) {
      // Wait briefly for any concurrent second pass (e.g. annotation + general) to finish MEMORY.md.
      await sleep(300);
      return readAll();
    }
    await sleep(100);
  }
  const finalSnap = readAll();
  const missing = expected.filter((f) => !(f in finalSnap));
  throw new Error('timed out waiting for memory files (' + missing.join(', ') + '); found: ' + Object.keys(finalSnap).join(', '));
}

/**
 * OD-B14: an OD Next turn of a several-turn scenario: the text the agent received, with each run's
 * done key as <key> (the first turn's bundle is checked against the Rust composer in the single-turn
 * OD Next scenarios); its promptTelemetry and promptCache fingerprint texts that carry the key, so
 * they are compared through the prompt and the cache's miss reason.
 */
function odNextTurnRecords(t) {
  // OD-B18: a turn run again on the same run (a retry, a reseeded resume) sent its prompt more than once.
  if (t.prompts.length < 1) throw new Error(t.engine + ': the mock received no prompt in one OD Next turn');
  const keyless = (text) => {
    let out = text;
    for (const key of new Set([...text.matchAll(/key="([0-9a-f]{16})"/g)].map((m) => m[1]))) out = out.split(key).join('<key>');
    return out.split(t.data).join('<data>');
  };
  const sent = t.prompts.at(-1).replace(/^user\nuser\ntext\n/, '');
  const records = { ...(t.prompts.length > 1 ? { earlierPrompts: t.prompts.slice(0, -1).map(keyless) } : {}), prompt: keyless(sent), promptBytes: Buffer.byteLength(sent), promptCache: { missReason: t.state.promptCache?.missReason ?? null } };
  t.state.promptTelemetry = '<promptTelemetry>';
  t.state.promptCache = '<promptCache>';
  if (t.status.promptCache) t.status.promptCache = '<promptCache>';
  delete t.prompts;
  return records;
}

function mockPrompts(dir) {
  let names = [];
  try { names = readdirSync(join(dir, '.mock')).filter((n) => n.startsWith('prompt-')).sort(); } catch {}
  return names.map((n) => readFileSync(join(dir, '.mock', n), 'utf8'));
}

/**
 * OD-B10: the prompt the agent received and the run's promptTelemetry and promptCache. The run's done
 * key (fresh every run) is in the prompt, so three fingerprints cover it; each is checked against this
 * side's own text with the daemon's own redaction (the compiled prompt-telemetry.js) and then marked,
 * and the key is written <key>. Every other fingerprint, the stable prompt hash and all sizes are
 * compared as they are. The records are taken out of state.json and the status answer with a marker
 * in their place, so the key order is still compared.
 */

/**
 * OD-B11: a turn the OD Next rollout takes (both sides: Rust leaves it to the daemon). The bundle the
 * agent received, the run's promptTelemetry and promptCache are each checked against the Rust OD Next
 * composer (the spekin-od-next-prompt binary) given this side's turn: the same body, settings, engine
 * address, applied snapshot and done key. They must be equal byte for byte; then the parts that cover
 * the key and the snapshot id (fingerprints, redacted sizes, the exact-send SHA-256) are marked and
 * the rest is compared between the sides as usual.
 */
function copyEngineData(from) {
  const to = mkdtempSync(join(tmpdir(), 'spk-odb20-data-'));
  cpSync(from, to, { recursive: true, filter: (src) => !/[\\/](projects|runs|od-next-task-inputs)$/.test(src) });
  return to;
}

/** OD-B21: a turn on the OD Next path; with `fallsBack` the daemon's OD Next preparation fails and it runs the turn on its legacy composer. */
const odNextOf = (sc) => Boolean(sc.rollout) && !sc.fallsBack;

/**
 * OD-B21: an OD Next turn Rust refuses (a visual comment). Both sides are the daemon's run, so the
 * prompt is compared with the done key marked and without asking the Rust composer to build it.
 */
function refusedOdNextRecords(side) {
  const t = side.state.promptTelemetry;
  if (!t?.odNextExactSend || !side.state.promptCache) throw new Error(side.engine + ': no OD Next promptTelemetry or promptCache');
  if (side.prompts.length < 1) throw new Error(side.engine + ': the mock received no prompt');
  const sent = side.prompts.at(-1).replace(/^user\nuser\ntext\n/, '');
  const key = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(sent)?.[1];
  const snapshotId = side.odNext?.[0]?.snapshot_id;
  if (!key || !snapshotId) throw new Error(side.engine + ': no done key or applied snapshot in the OD Next turn Rust left to the daemon');
  const swap = (s) => s.split(key).join('<key>').split(snapshotId).join('<snapshot>').split(side.data).join('<data>');
  const checked = '<checked: the daemon ran this turn>';
  for (const field of ['promptFingerprint', 'stackFingerprint', 'redactedBytes']) t[field] = checked;
  for (const s of t.sections ?? []) {
    s.fingerprint = checked;
    s.redactedBytes = checked;
    if (typeof s.redactedContent === 'string') s.redactedContent = swap(s.redactedContent);
  }
  t.odNextExactSend.sha256 = checked;
  const records = { prompt: swap(sent), promptBytes: Buffer.byteLength(sent), rustComposer: 'left to the daemon', promptTelemetry: t, promptCache: JSON.parse(swap(JSON.stringify(side.state.promptCache))), statusPromptCache: sortedKeys(JSON.parse(swap(JSON.stringify(side.status.promptCache ?? {})))) };
  side.state.promptTelemetry = '<promptTelemetry>';
  side.state.promptCache = '<promptCache>';
  side.status.promptCache = '<promptCache>';
  delete side.prompts;
  return records;
}

/** A scenario's files in the project folder. OD-B21: a reference as bytes ({ b64 }), a symlink ({ link }) or a run of one byte ({ fill }). */
function writeProjectFiles(dir, files) {
  for (const [path, text] of Object.entries(files ?? {})) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    if (typeof text === 'string') writeFileSync(file, text);
    else if (text.link) symlinkSync(text.link, file);
    else if (text.fill !== undefined) writeFileSync(file, Buffer.alloc(text.fill, 0x6d));
    else writeFileSync(file, Buffer.from(text.b64, 'base64'));
  }
}

/** OD-B21: `serializeOdNextAttachmentFactsV1` / `serializeOdNextWorkspaceInputFactsV1` of a task's manifest. */
function taskFacts(od, tasks) {
  const task = tasks.at(-1)?.task_execution_id;
  if (!task) return null;
  const manifest = JSON.parse(readFileSync(join(od, 'od-next-task-inputs', task, 'manifest.json'), 'utf8'));
  return { attachments: contracts.serializeOdNextAttachmentFactsV1(manifest.requestInputFacts), requestInputFacts: contracts.serializeOdNextWorkspaceInputFactsV1(manifest.requestInputFacts) };
}

function odNextRecords(side, sc, ports, server) {
  const t = side.state.promptTelemetry;
  if (!t?.odNextExactSend || !side.state.promptCache) throw new Error(side.engine + ': no OD Next promptTelemetry or promptCache');
  // OD-B18: a retried turn sends its prompt again; the last one is the run's, the earlier ones are
  // compared as they are (their keys normalised).
  if (side.prompts.length < 1) throw new Error(side.engine + ': the mock received no prompt');
  const sent = side.prompts.at(-1).replace(/^user\nuser\ntext\n/, '');
  const key = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(sent)?.[1];
  const snapshotId = side.odNext?.[0]?.snapshot_id;
  if (!key || !snapshotId) throw new Error(side.engine + ': no done key or applied snapshot in the OD Next turn');
  // OD-B19: a Spekin project's metadata is stated in the bundle.
  const metadata = side.projectMetadata ? JSON.parse(side.projectMetadata) : null;
  const input = { odRoot: odDir, locale: sc.body?.locale ?? null, model: sc.body?.model ?? null, userInstructions: sc.appConfig?.customInstructions ?? '', daemonUrl: 'http://127.0.0.1:' + ports.odPort, snapshotId, doneKey: key, currentPrompt: sc.body?.currentPrompt ?? sc.message, toolToken: true, metadata,
    // OD-B20: the turn's memory, craft and connected MCP servers, derived by the Rust side from this
    // side's engine data folder and conversation.
    odData: side.odDataCopy, message: sc.body?.message ?? sc.message, conversationId: 'meranti-gate-chat',
    // OD-B21 (card A4): the frozen references' and the comments' facts.
    ...(side.taskFacts ?? {}) };
  delete side.taskFacts;
  const ran = spawnSync(join(dirname(server), 'spekin-od-next-prompt'), [], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  rmSync(side.odDataCopy, { recursive: true, force: true });
  delete side.odDataCopy;
  if (ran.status !== 0) throw new Error('spekin-od-next-prompt: ' + ran.stderr);
  const rust = JSON.parse(ran.stdout);
  if (rust.refused) throw new Error(side.engine + ': the Rust composer refused the turn: ' + rust.refused);
  if (rust.prompt !== sent) throw new Error(side.engine + ': the Rust OD Next bundle is not the one the agent received (' + Buffer.byteLength(rust.prompt) + ' vs ' + Buffer.byteLength(sent) + ' bytes)');
  if (JSON.stringify(rust.promptTelemetry) !== JSON.stringify(t)) throw new Error(side.engine + ': the Rust promptTelemetry is not the run\'s');
  // OD-B19 (card 2b): a run continued in its native session resumed it on its last attempt, so its
  // promptCache is a resumed one, not a first turn's; it is still compared between the sides below.
  const continued = (side.sse?.frames ?? []).some((f) => f.event === 'run_retry_attempted' && f.data?.retry_strategy === 'native_session_continue');
  if (!continued && JSON.stringify(rust.promptCache) !== JSON.stringify(side.state.promptCache)) throw new Error(side.engine + ': the Rust promptCache is not the run\'s');
  const checked = '<checked: equal to the Rust composer>';
  for (const field of ['promptFingerprint', 'stackFingerprint', 'redactedBytes']) t[field] = checked;
  for (const s of t.sections) { s.fingerprint = checked; s.redactedBytes = checked; }
  t.odNextExactSend.sha256 = checked;
  // OD-B19: a Spekin project's binding (its own snapshot id and bind time) is fresh on each side.
  const binding = metadata?.scenarioBinding;
  const swap = (s) => {
    let out = s.split(key).join('<key>').split(snapshotId).join('<snapshot>');
    if (binding?.snapshotId) out = out.split(binding.snapshotId).join('<project snapshot>');
    if (binding?.boundAt) out = out.split(String(binding.boundAt)).join('<bound at>');
    return out;
  };
  const records = { ...(side.prompts.length > 1 ? { earlierPrompts: side.prompts.slice(0, -1).map((p) => swap(p).replace(/key="[0-9a-f]{16}"/g, 'key="<key>"').split(side.data).join('<data>')) } : {}), prompt: swap(sent).split(side.data).join('<data>'), promptBytes: Buffer.byteLength(sent), rustComposer: 'equal', promptTelemetry: t, promptCache: side.state.promptCache, statusPromptCache: sortedKeys(side.status.promptCache) };
  side.state.promptTelemetry = '<promptTelemetry>';
  side.state.promptCache = '<promptCache>';
  side.status.promptCache = '<promptCache>';
  delete side.prompts;
  delete side.odNext;
  return records;
}

/** The status answer is compared without key order (NORMALISED). */
const sortedKeys = (v) => Object.fromEntries(Object.keys(v ?? {}).sort().map((k) => [k, v[k]]));

function promptRecords(side) {
  // OD-B18: a retried or reseeded run sends a prompt per attempt; the last one is checked, the earlier ones compared.
  const keys = side.sse.frames.filter((f) => f.event === 'agent' && f.data?.type === 'done_key').map((f) => f.data.key);
  const key = keys.at(-1);
  const t = side.state.promptTelemetry;
  if (!key || !t || !side.state.promptCache) throw new Error(side.engine + ': no done key, promptTelemetry or promptCache (frames: ' + side.sse.frames.map((f) => f.event).join(' ') + '; state: ' + Object.keys(side.state).join(' ') + ')');
  if (side.prompts.length < 1) throw new Error(side.engine + ': the mock received no prompt');
  const sent = side.prompts.at(-1).replace(/^user\nuser\ntext\n/, '');
  const sha = (s) => 'sha256:' + createHash('sha256').update(s, 'utf8').digest('hex');
  const client = t.sections.find((s) => s.kind === 'clientSystemPrompt');
  if (t.promptFingerprint !== sha(redactPromptText(sent))) throw new Error(side.engine + ': promptFingerprint is not the redacted prompt the agent received');
  if (client.truncated || client.fingerprint !== sha(client.redactedContent)) throw new Error(side.engine + ': the client section fingerprint is not its content');
  if (t.stackFingerprint !== sha(JSON.stringify(t.sections.map(({ kind, ordinal, fingerprint }) => ({ kind, ordinal, fingerprint }))))) throw new Error(side.engine + ': stackFingerprint');
  // The redaction can match inside the key itself (digits read as a phone number), so the sizes of
  // the redacted text depend on the key too: each is checked against this side's prompt.
  const clientText = sent.slice(sent.indexOf('Turn completion marker:'), sent.indexOf('\n\n## Design Files workspace'));
  const bytes = (s) => Buffer.byteLength(s ?? '');
  if (client.redactedContent !== redactPromptText(clientText) || client.redactedBytes !== bytes(client.redactedContent)) throw new Error(side.engine + ': the client section is not the redacted client instructions of the prompt');
  if (t.redactedBytes !== bytes(redactPromptText(sent))) throw new Error(side.engine + ': redactedBytes');
  if (t.redactedContentBytes !== t.sections.reduce((n, s) => n + bytes(s.redactedContent), 0)) throw new Error(side.engine + ': redactedContentBytes');
  t.promptFingerprint = '<checked: the redacted prompt>';
  t.stackFingerprint = '<checked: the sections>';
  t.redactedBytes = '<checked: the redacted prompt>';
  t.redactedContentBytes = '<checked: the sections>';
  client.fingerprint = '<checked: its content>';
  client.redactedBytes = '<checked: its content>';
  client.redactedContent = '<checked: the redacted client instructions of the prompt>';
  const swap = (s) => s.split(key).join('<key>');
  const swapAll = (s) => keys.reduce((acc, k) => acc.split(k).join('<key>'), s).split(side.data).join('<data>');
  const records = { ...(side.prompts.length > 1 ? { earlierPrompts: side.prompts.slice(0, -1).map(swapAll) } : {}), prompt: swap(sent).split(side.data).join('<data>'), promptBytes: Buffer.byteLength(sent), promptTelemetry: t, promptCache: side.state.promptCache, statusPromptCache: sortedKeys(side.status.promptCache) };
  side.state.promptTelemetry = '<promptTelemetry>';
  side.state.promptCache = '<promptCache>';
  side.status.promptCache = '<promptCache>';
  delete side.prompts;
  return records;
}

/** OD-B18: adjacent text (or thinking) events of one message folded into one, as a read folds them. */
function foldText(events) {
  const out = [];
  for (const e of events) {
    const last = out.at(-1);
    if (last && (e.kind === 'text' || e.kind === 'thinking') && last.kind === e.kind && last.message === e.message && typeof last.text === 'string' && typeof e.text === 'string' && Object.keys(e).length === Object.keys(last).length) last.text += e.text;
    else out.push({ ...e });
  }
  return out;
}

function frames(text) {
  return text.split('\n\n').filter((f) => f.trim() && !f.startsWith(':')).map((f) => {
    const field = (name) => f.split('\n').filter((l) => l.startsWith(name + ': ')).map((l) => l.slice(name.length + 2)).join('\n');
    if (!field('data')) throw new Error('not an event stream: ' + text.slice(0, 400));
    return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
  });
}

/** Drop what is excluded (EXCLUDED), so the rest must be equal. */
function exclude(side) {
  const drop = (o, keys) => { if (o && typeof o === 'object') for (const k of Object.keys(keys)) delete o[k]; return o; };
  const events = (list, pick) => list
    .filter((e) => !(pick(e).event === 'diagnostic' && EXCLUDED.diagnostics[pick(e).data?.type]))
    .map((e) => { const x = pick(e); if (x.event === 'start') drop(x.data, EXCLUDED.start); if (x.event === 'end') drop(x.data, EXCLUDED.end); return e; });
  side.sse.frames = events(side.sse.frames, (e) => e);
  side.journal = events(side.journal, (e) => e);
  drop(side.state, EXCLUDED.state);
  // OD-B18: a stop's answer carries the run's status, read as the status answer is.
  for (const status of [side.status, side.stop?.body?.run].filter(Boolean)) {
    drop(status, EXCLUDED.status);
    for (const path of Object.keys(EXCLUDED.statusDiagnostics)) {
      const keys = path.split('.');
      const parent = keys.slice(0, -1).reduce((o, k) => o?.[k], status.executionDiagnostics);
      if (parent) delete parent[keys.at(-1)];
    }
  }
  for (const m of side.messages) {
    drop(m, EXCLUDED.messages);
    if (Array.isArray(m.events_json)) m.events_json = m.events_json.filter((e) => !(e.kind === 'diagnostic' && EXCLUDED.diagnostics[e.type]));
  }
  side.tables = Object.fromEntries(Object.entries(side.tables).filter(([t]) => !EXCLUDED.tables[t]));
  // Ids are renumbered after the excluded events went, so both sides count the same frames.
  const renumber = (list) => list.forEach((e, i) => { e.id = i + 1; });
  renumber(side.sse.frames);
  renumber(side.journal);
  return side;
}

/** Ids and times as NORMALISED says, nothing else. */
function normalise(side) {
  const ids = new Map();
  const data = side.data;
  delete side.data;
  const walk = (v, key, parent) => {
    if (typeof v === 'number') {
      if (/^(durationMs|elapsedMs|firstTokenMs|duration_ms)$/.test(key ?? '')) return '<ms>';
      // OD-B16: the syntax check's measured durations (checkerDurationMs, repairDurationMs, ...).
      if (/.DurationMs$/.test(key ?? '')) return '<ms>';
      // A measured duration in the status diagnostics: { durationMs: { value, ... } }.
      if (key === 'value' && /DurationMs$|^durationMs$/.test(parent ?? '')) return '<ms>';
      if (/^(childPid|processGroupId)$/.test(key ?? '')) return '<pid>';
      // OD-B18: a retry's back-off has a random jitter (run_retry_attempted retry_delay_ms).
      if (key === 'retry_delay_ms') return '<ms>';
      return v >= 1e12 ? '<time>' : v;
    }
    if (typeof v === 'string') {
      let s = v.split(data).join('<data>');
      s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => { if (!ids.has(u)) ids.set(u, '<id' + (ids.size + 1) + '>'); return ids.get(u); });
      s = s.replace(/\bodnext_[0-9a-f]{32}\b/g, '<odnext>').replace(/("[A-Za-z]+At":)\d{12,}/g, '$1"<time>"');
      // OD-B13: file times in JSON text (produced_files_json mtime, a version manifest's createdAt).
      s = s.replace(/("(?:mtime|[A-Za-z]+At)":\s*)\d{12,}(\.\d+)?/g, '$1"<time>"');
      // OD-B19: a time under a key ending in At inside JSON text that is itself inside JSON text (a
      // Spekin project's scenario binding in a stored bundle: \"boundAt\": ...).
      s = s.replace(/(\\+"[A-Za-z]+At\\+":\s*)\d{12,}/g, '$1<time>');
      // OD-B14: the span times of a task's display timing (display_timing_json).
      s = s.replace(/("(?:start|end)":)\d{12,}/g, '$1"<time>"');
      s = s.replace(/\bmsg_[0-9a-f]{24}\b/g, '<msg>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>');
      if (/^[0-9a-f]{16}$/.test(s)) s = '<key>';
      // OD-B15: run done keys inside text (a production turn's host protocol, a bundle's gate) and
      // the production run's ids, which hash the task id.
      s = s.replace(/key=(\\?")[0-9a-f]{16}(\\?")/g, 'key=$1<key>$2').replace(/key is [0-9a-f]{16}/g, 'key is <key>');
      s = s.replace(/\bodnext_assistant_[0-9a-f]{32}\b/g, '<odnext_assistant>').replace(/\bodnext_run_[0-9a-f]{40}\b/g, '<odnext_run>');
      return s;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, key)]));
    return v;
  };
  return walk(side);
}

/** OD-B13: a scenario of several turns, compared turn by turn and then as a conversation. */
function compareTurns(sc, daemon, rust) {
  if (rust.startedBy !== 'rust') throw new Error(sc.name + ': not every Rust turn came from Rust (' + rust.startedBy + ')');
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  const prepared = [daemon, rust].map((side) => {
    for (const t of side.turns) {
      Object.assign(t, { engine: side.engine, data: side.data });
      t.promptRecords = sc.rollout ? odNextTurnRecords(t) : promptRecords(t);
      if (t.production) {
        const p = t.production;
        Object.assign(p, { engine: side.engine, data: side.data });
        p.promptRecords = odNextTurnRecords(p);
        delete p.engine;
        delete p.data;
        const wp = { sse: p.sse, journal: p.journal, state: p.state, status: p.status, messages: [], tables: {} };
        exclude(wp);
        p.journal = wp.journal;
      }
      delete t.engine;
      delete t.data;
      const w = { sse: t.sse, journal: t.journal, state: t.state, status: t.status, messages: [], tables: {} };
      exclude(w);
      t.journal = w.journal;
    }
    const w = { sse: { frames: [] }, journal: [], state: {}, status: { executionDiagnostics: {} }, messages: side.messages, tables: side.tables };
    exclude(w);
    side.tables = w.tables;
    delete side.engine;
    delete side.startedBy;
    const n = normalise(side);
    for (const t of n.turns) {
      t.status = sorted(t.status);
      if (t.production) t.production.status = sorted(t.production.status);
      for (const k of ['steer', 'steerLate', 'steerEmpty']) if (t[k]?.body?.run) t[k].body.run = sorted(t[k].body.run);
    }
    return n;
  });
  const [d, r] = prepared;
  if (dump) {
    mkdirSync(dump, { recursive: true });
    writeFileSync(join(dump, sc.name + '.daemon.json'), JSON.stringify(d, null, 1));
    writeFileSync(join(dump, sc.name + '.rust.json'), JSON.stringify(r, null, 1));
  }
  const diff = differences(d, r);
  const counts = d.turns.map((t, i) => 'turn ' + (i + 1) + ': SSE ' + t.sse.frames.length + '/' + r.turns[i]?.sse.frames.length + ', prompt ' + t.promptRecords.promptBytes + '/' + r.turns[i]?.promptRecords.promptBytes + ' bytes, ' + t.promptRecords.promptCache.missReason + '/' + r.turns[i]?.promptRecords.promptCache.missReason + (t.production ? ', production run SSE ' + t.production.sse.frames.length + '/' + r.turns[i]?.production?.sse.frames.length + ', prompt ' + t.production.promptRecords.promptBytes + '/' + r.turns[i]?.production?.promptRecords.promptBytes + ' bytes, ' + t.production.promptRecords.promptCache.missReason + '/' + r.turns[i]?.production?.promptRecords.promptCache.missReason : '')).join('; ') + '; ' + d.messages.length + '/' + r.messages.length + ' messages, ' + d.sessions.length + '/' + r.sessions.length + ' sessions';
  if (diff.length) {
    console.log('FAIL ' + sc.name + ' (' + counts + '): ' + diff.length + ' difference(s)');
    for (const line of diff.slice(0, 40)) console.log('  ' + line);
    return false;
  }
  // OD-B17 (card 4d): the recall of the earlier turn's task list is in that turn's request, on both sides.
  if (sc.recall) {
    const heading = "## Where an earlier turn's task list stood";
    const has = [d, r].map((side) => side.turns[sc.recall - 1].promptRecords.prompt.includes(heading));
    if (!has.every(Boolean)) {
      console.log('FAIL ' + sc.name + ': turn ' + sc.recall + ' has no task-list recall (daemon ' + has[0] + ', rust ' + has[1] + ')');
      return false;
    }
    console.log('ok   ' + sc.name + ' (' + counts + ', daemon = rust; turn ' + sc.recall + ' recalls the task list)');
    return true;
  }
  console.log('ok   ' + sc.name + ' (' + counts + ', daemon = rust)');
  return true;
}

function differences(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const inner = keys.flatMap((k) => differences(a[k], b[k], path + (Array.isArray(a) ? '[' + k + ']' : '.' + k)));
    // Same keys, other order: the serialised order differs (state.json and events keep JS key order).
    if (!inner.length && !Array.isArray(a)) return [path + ': key order ' + JSON.stringify(Object.keys(a)) + ' vs ' + JSON.stringify(Object.keys(b))];
    return inner;
  }
  return [path + ': daemon ' + JSON.stringify(a)?.slice(0, 300) + ' | rust ' + JSON.stringify(b)?.slice(0, 300)];
}

const server = serverBin();
let failed = 0;
// --only a,b: just these scenarios (by name).
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const RUN = only ? SCENARIOS.filter((s) => only.includes(s.name)) : SCENARIOS;
console.log('Normalised: ' + NORMALISED.length + ' kinds (ids and times only). Excluded until their card: ' + Object.values(EXCLUDED).reduce((n, o) => n + Object.keys(o).length, 0) + ' fields, events or tables.');
for (const sc of RUN) {
  const { name } = sc;
  // Both sides on the same ports: the engine's address is in the prompt.
  const ports = { odPort: await freePort(), apiPort: await freePort(), webPort: await freePort() };
  const daemon = await scenario('daemon', sc, server, ports);
  if (process.env.SPEKIN_PARITY_TRACE) console.error('daemon side done: ' + name);
  if (dump && daemon.strategyRows) {
    mkdirSync(dump, { recursive: true });
    writeFileSync(join(dump, name + '.daemon.rows.json'), JSON.stringify(daemon.strategyRows, null, 1));
  }
  const rust = await scenario('rust', sc, server, ports);
  if (sc.turns) {
    if (!compareTurns(sc, daemon, rust)) failed++;
    continue;
  }
  if (rust.startedBy !== (sc.refuses ? 'daemon' : 'rust')) throw new Error('the Rust-mode start came from ' + rust.startedBy);
  delete daemon.startedBy;
  delete rust.startedBy;
  if (!odNextOf(sc)) {
    delete daemon.create;
    delete rust.create;
  }
  if (dump) {
    mkdirSync(dump, { recursive: true });
    for (const side of [daemon, rust]) writeFileSync(join(dump, name + '.' + side.engine + '.raw.json'), JSON.stringify({ prompts: side.prompts, promptTelemetry: side.state.promptTelemetry, promptCache: side.state.promptCache, statusCache: side.status.executionDiagnostics?.cache, statusPromptCache: side.status.promptCache }, null, 1));
  }
  const composerChecked = odNextOf(sc) && !sc.refuses;
  const [dp, rp] = composerChecked ? [odNextRecords(daemon, sc, ports, server), odNextRecords(rust, sc, ports, server)] : odNextOf(sc) ? [refusedOdNextRecords(daemon), refusedOdNextRecords(rust)] : [promptRecords(daemon), promptRecords(rust)];
  // OD-B12: the OD Next create, replayed by Rust on both sides (in scenario) and written by Rust on its own.
  let createNote = '';
  if (composerChecked) {
    const written = await rustWrittenCreate(sc, server, ports);
    const onlyCreate = (side, create) => {
      const c = structuredClone(create);
      delete c.replayed;
      for (const [t, cols] of Object.entries(AT_AGENT_START)) for (const row of c.rows[t]) for (const col of cols) delete row[col];
      // File names carry the task id: <odnext>, as in the values.
      c.files = Object.fromEntries(Object.entries(c.files).map(([k, v]) => [k.replace(/odnext_[0-9a-f]{32}/, '<odnext>'), v]));
      const keyed = (s) => s.replace(/<od-production-ready key="[0-9a-f]{16}" \/>/g, '<od-production-ready key="<key>" />');
      for (const row of [...c.rows.strategy_task_executions, ...c.rows.strategy_task_runs]) {
        if (row.prompt_bundle_text) row.prompt_bundle_text = keyed(row.prompt_bundle_text);
        if (row.final_text) row.final_text = keyed(row.final_text);
      }
      return normalise({ data: side, create: c }).create;
    };
    const cd = onlyCreate(daemon.data, daemon.create);
    const cw = onlyCreate(written.data, { answer: written.answer, state: written.state, message: written.message, rows: written.rows, files: written.files, frames: written.frames });
    const createDiff = differences(cd, cw, 'create');
    if (createDiff.length) {
      failed++;
      console.log('FAIL ' + name + ' create written by Rust: ' + createDiff.length + ' difference(s)');
      for (const line of createDiff.slice(0, 40)) console.log('  ' + line);
    }
    createNote = '; OD Next create: Rust replay = daemon on both sides (' + daemon.create.replayed + ' / ' + rust.create.replayed + ' values), Rust-written create = daemon\'s (' + Object.keys(cw.rows).reduce((n, t) => n + cw.rows[t].length, 0) + ' rows, ' + Object.keys(cw.files).length + ' files and modes, ' + cw.frames.length + ' frames)' + (createDiff.length ? ' FAILED' : '');
    delete daemon.create;
    delete rust.create;
  }
  // OD-B16: what the compared records say of the syntax check and the empty answer.
  const syntaxNote = (() => {
    const all = daemon.sse.frames;
    const end = all.find((f) => f.event === 'end')?.data;
    const v = end?.deliverableSyntaxValidation;
    const parts = [];
    if (v) parts.push('syntax ' + v.finalization?.initialStatus + ' -> ' + v.status + ', ' + v.finalization?.action + (v.finalization?.reason ? ' ' + v.finalization.reason : '') + (v.finalization?.committedRepairRules?.length ? ' (' + v.finalization.committedRepairRules.join(', ') + ')' : ''));
    if (all.some((f) => f.event === 'diagnostic' && f.data?.type === 'deliverable_syntax_validation')) parts.push('diagnostic sent');
    if (all.some((f) => f.data?.name === 'filesystem_empty_answer_autofilled')) parts.push('empty answer autofilled');
    if (daemon.projectFiles) parts.push(daemon.projectFiles.length + ' project files compared');
    // OD-B17 (card 4e-2): the sub-agent facts and the coverage the daemon sent (equal on both sides below).
    const fact = (name) => all.filter((f) => f.event === 'agent' && f.data?.type === 'diagnostic' && f.data?.name === name).length;
    const coverage = all.find((f) => f.event === 'agent' && f.data?.name === 'child_evidence_coverage_v1')?.data?.coverage;
    const [childFacts, toolFacts] = [fact('claude_child_runtime_fact'), fact('claude_child_tool_runtime_fact')];
    if (coverage) parts.push('sub-agent facts ' + childFacts + ' child and ' + toolFacts + ' tool, coverage ' + coverage.availability + ' with ' + coverage.knownChildCount + ' known');
    if (sc.children !== undefined && (coverage?.knownChildCount !== sc.children || childFacts === 0)) {
      failed++;
      parts.push('FAILED: expected ' + sc.children + ' known sub-agent(s) with facts');
    }
    return parts.length ? '; ' + parts.join(', ') : '';
  })();
  const [d, r] = [normalise(exclude(daemon)), normalise(exclude(rust))];
  if (sc.restartAfter) {
    console.log('     (restart: message event batches left ' + d.batches + ' daemon, ' + r.batches + ' rust)');
    for (const side of [d, r]) {
      side.batches = '<batches>';
      if (side.tables.message_event_batches !== undefined) side.tables.message_event_batches = '<batches>';
    }
  }
  d.promptRecords = dp;
  r.promptRecords = rp;
  delete d.engine;
  delete r.engine;
  if (dump) {
    mkdirSync(dump, { recursive: true });
    writeFileSync(join(dump, name + '.daemon.json'), JSON.stringify(d, null, 1));
    writeFileSync(join(dump, name + '.rust.json'), JSON.stringify(r, null, 1));
  }
  // The status answer: JSON values, key order aside (NORMALISED).
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  d.status = sorted(d.status);
  r.status = sorted(r.status);
  if (d.stop) d.stop = sorted(d.stop);
  if (r.stop) r.stop = sorted(r.stop);
  // A stop the agent ignores. The SIGKILL close is compared; the in-flight talk is not, because
  // the 600 ms mock gap and the 700 ms cancel grace do not land on the same chunk.
  if (sc.dropTalk) {
    const talk = (e) => (e.event === 'agent' && e.data?.type === 'text_delta') || e.kind === 'text';
    for (const side of [d, r]) {
      side.sse.frames = side.sse.frames.filter((e) => !talk(e));
      side.journal = side.journal.filter((e) => !talk(e));
      // The dropped chunk still held an id, so the close frames are numbered again.
      side.sse.frames.forEach((e, i) => { e.id = i + 1; });
      side.journal.forEach((e, i) => { e.id = i + 1; });
      for (const m of side.messages ?? []) {
        if (m.role !== 'assistant') continue;
        m.content = '<talk>';
        if (Array.isArray(m.events_json)) m.events_json = m.events_json.filter((e) => e.kind !== 'text');
      }
    }
  }
  const diff = differences(d, r);
  const counts = 'SSE ' + d.sse.frames.length + '/' + r.sse.frames.length + ' frames, journal ' + d.journal.length + '/' + r.journal.length + ' lines, ' + d.messages.length + '/' + r.messages.length + ' messages, prompt ' + dp.promptBytes + '/' + rp.promptBytes + ' bytes';
  if (diff.length) {
    failed++;
    console.log('FAIL ' + name + ' (' + counts + '): ' + diff.length + ' difference(s)');
    for (const line of diff.slice(0, 40)) console.log('  ' + line);
  } else console.log('ok   ' + name + ' (' + counts + (composerChecked ? ', daemon = rust; Rust started it; bundle, promptTelemetry and promptCache = the Rust composer\'s on both sides' + createNote + syntaxNote + ')' : odNextOf(sc) ? ', daemon = rust; Rust left it to the daemon' + syntaxNote + ')' : ', daemon = rust' + syntaxNote + ')'));
}
console.log(failed ? failed + ' of ' + RUN.length + ' scenario(s) differ' : 'run-start parity: ' + RUN.length + '/' + RUN.length + ' scenarios equal');
process.exit(failed ? 1 : 0);
