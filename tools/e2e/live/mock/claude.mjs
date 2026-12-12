// A deterministic claude CLI for the live proofs (card OD-A3). It speaks claude's stream-json with
// OpenDesign's own mock renderer (vendor/open-design/mocks/lib/format-claude.mjs, zero tokens) and,
// unlike OpenDesign's replay mocks, writes the file it says it wrote, so the artifact path is real.
// The latest marker in the prompt picks the behaviour:
//   (none)             write index.html, version 1
//   [mock:v2]          rewrite index.html, version 2
//   [mock:md]          answer in Markdown with raw HTML in it, write nothing
//   [mock:slow]        talk for a minute, write nothing (for Stop)
//   [mock:stopwrite]   rewrite index.html, version 3, then talk for a minute (for Stop)
//   [mock:stubborn]    (OD-B18) ignore SIGTERM and talk for a minute (for Stop's SIGKILL)
//   [mock:fail]        exit 1 with an error on stderr, write nothing
//   [mock:failwrite]   rewrite index.html, version 4, then exit 1
//   [mock:ready]       (OD-B15) an OD Next plan that ends with the run's production-ready marker
//                      (the key the prompt names); the production turn after it writes index.html
//   [mock:syntaxfix]   (OD-B16) write index.html with a script missing a closing paren (the
//                      daemon's safe fixer repairs it)
//   [mock:syntaxbad]   (OD-B16) write index.html with a stray closing brace (the fixer refuses)
//   [mock:quiet]       (OD-B16) write index.html and answer with no text (the empty-answer fallback)
//   [mock:todo]        (OD-B17) declare a task list (TodoWrite: one step done, two open), write index.html
//   [mock:task]        (OD-B17) start a Task sub-agent that looks at the folder (its own frames carry
//                      parent_tool_use_id), then write index.html
//   [mock:steer]       (OD-B13) wait up to 20 s for one more stream-json user line (a steer), keep it
//                      in .mock/steer-<time>.txt and answer with it, write nothing
//   [mock:crash]       (OD-B18) die by SIGKILL before any output
//   [mock:streamerror] (OD-B18) report an upstream error in the stream (a result with is_error after one
//                      turn), then exit 1
//   [mock:silent]      (OD-B18) say nothing for two minutes (for the inactivity watchdog)
//   [mock:flaky]       (OD-B18) the first attempt in a folder fails before any output with an overloaded
//                      error on stderr (the daemon retries it); later attempts write index.html
//   [mock:noresume]    (OD-B18) refuse a --resume as claude does when the session is gone (stderr and
//                      a result with is_error, 0 turns, 0 API time); without --resume write index.html v2
//   [mock:posttool]    (OD-B19) call a tool (Glob), then stall (the inactivity watchdog ends the attempt;
//                      (the daemon continues the native session with its continuation prompt, which
//                      carries no marker, so the continued attempt writes index.html v1)
//   [mock:mem]         (OD-B22) when called in `--output-format text` mode by memory-llm.ts / Rust
//                      memory_extract.rs, return a deterministic JSON memory entry (Meranti Yard);
//                      `[mock:memfail]` exits 1 to exercise failed background extraction.
// A Spekin planning prompt (card OD-A7, apps/web/src/planning/live-prompts.ts) newer than any marker
// writes the four planning files; changed interview answers are written into them.
// A Spekin style prompt (card OD-A5, apps/web/src/style/style-prompts.ts) newer than any marker reads
// the listed reference images and writes DESIGN.md ("Set <token> to <value>" changes that row).
// Every prompt received is kept in .mock/prompt-<time>.txt of the project folder, so a proof can see
// what a run was told. SPEKIN_MOCK_HOLD_MS (OD-B12) holds the run that long after the prompt is kept,
// so a parity tool can read what the start wrote while the run is still working.
// Card OD-A4 (apps/web/src/data/frame-edit.ts), the newest of these wins the same way:
//   [spekin:edit]      replace the text of the one element the prompt gives (by its outer HTML)
//   [spekin:takes]     write each take file the prompt lists, from the page it names
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const argv = process.argv.slice(2);
if (argv.includes('--version')) {
  console.log('2.1.0 (Claude Code mock)');
  process.exit(0);
}
if (argv[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'mock' }));
  process.exit(0);
}
if (argv.includes('--help')) {
  console.log('Usage: claude -p [options]\n  --input-format\n  --output-format\n  --include-partial-messages\n  --forward-subagent-text\n  --add-dir\n  --permission-mode');
  process.exit(0);
}

// OD-B22: background memory extraction (`memory-llm.ts` / Rust `memory_extract.rs`) invokes claude
// with `--input-format text --output-format text` and closes stdin after writing the full prompt.
// Never write `.mock/prompt-*.txt` here (cwd is the daemon repo root or tmpdir).
const outFmtIdx = argv.indexOf('--output-format');
if (outFmtIdx !== -1 && argv[outFmtIdx + 1] === 'text') {
  let stdinText = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) stdinText += chunk;
  const userSection = stdinText.split('\n## User message\n')[1]?.split('\n## Assistant reply\n')[0] ?? stdinText;
  if (userSection.includes('[mock:memfail]')) {
    console.error('mock memory extractor failed');
    process.exit(1);
  }
  if (stdinText.includes('You are a memory distiller')) {
    const entries = (userSection.includes('wider') || userSection.includes('[mock:mem]'))
      ? [
          {
            type: 'feedback',
            name: 'Wide crane tables',
            description: 'Keep crane tables wide enough for full berth columns',
            body: 'Always keep crane tables wide enough so berth columns never clip.',
          },
          {
            type: 'project',
            name: 'Ignored project noise',
            description: 'Must be filtered out by the annotation distiller',
            body: 'Annotation distiller only keeps feedback and rule entries.',
          },
        ]
      : [];
    process.stdout.write(JSON.stringify({ entries }) + '\n');
    process.exit(0);
  }
  if (stdinText.includes('You are a memory extractor')) {
    const entries = userSection.includes('[mock:mem]')
      ? [
          {
            type: 'project',
            name: 'Meranti Berth 4 Totals',
            description: 'Show Berth 4 crane totals in metric tonnes',
            body: 'All Meranti Yard Berth 4 tables display crane totals in metric tonnes.',
          },
        ]
      : [];
    process.stdout.write(JSON.stringify({ entries }) + '\n');
    process.exit(0);
  }
  process.stdout.write('{"entries":[]}\n');
  process.exit(0);
}

/** The first stream-json user line; the daemon keeps stdin open, so do not wait for its end. */
function readPrompt() {
  return new Promise((resolve) => {
    let all = '';
    let timer = setTimeout(() => resolve(all), 5000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      all += chunk;
      if (!all.includes('\n')) return;
      clearTimeout(timer);
      timer = setTimeout(() => resolve(all), 100);
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(all);
    });
  });
}

/** The four planning files, built from the idea and the answers in the prompt. */
async function planning(request) {
  const idea = /"""\n([\s\S]*?)\n"""/.exec(request)?.[1] ?? 'the idea';
  const given = new Map([...request.matchAll(/^- (Q\d+): (.*)$/gm)].filter((m) => !m[2].startsWith('asks:')).map((m) => [m[1], m[2]]));
  const kind = /^\[spekin:planning:(\w+)\]/.exec(request)?.[1] ?? 'start';
  const asked = /The request, in the words of the person:\n([\s\S]*?)\nEnd of the request\./.exec(request)?.[1] ?? '';
  const who = given.get('Q1') ?? 'The project control lead who runs the weekly cost review.';
  const often = given.get('Q2') ?? 'Every Friday before the cost review.';
  const files = {
    'interview.md': `# Interview

Proposed answers for: ${idea}

## Q1. Who uses it first?
Answer: ${who}
Assumption: One lead owns the weekly numbers.

## Q2. How often is it read?
Answer: ${often}
Assumption: The review stays weekly.

## Q3. Where do the budgets come from?
Answer: A spreadsheet export per package.
Assumption: No system integration in the first version.
`,
    'decisions.md': `# Decision log

## D-001: The first user
Decision: ${who}
Why: The interview answer to Q1.
Rejected: Every site user at once.
From: Q1

## D-002: Rhythm
Decision: ${often}
Why: The interview answer to Q2.
Rejected: A live feed.
From: Q2
`,
    'pitch.md': `# Pitch

## Problem
Package spend against budget is rebuilt by hand each week.

## For whom
${who}

## Outcome
One page that shows **which package is over**.

## Smallest version
- Import the budget sheet
- Show spend against budget per package

## Not now
Forecasting.${asked ? '\n\nAsked: ' + asked : ''}

## Risks
<script>document.title = 'planted'</script> The sheet changes shape.
`,
    'spec.md': `# Specification

## Requirements

### R-001: Package view
The system shall show spend against budget for every package.

- A package over budget is marked.

### R-002: Reading rhythm
The system shall be ready for this rhythm: ${often}

- The date of the last import is shown.

| Id | Source |
|----|--------|
| R-001 | D-001 |
| R-002 | D-002 |
`,
  };
  const events = [{ type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 }];
  for (const [name, content] of Object.entries(files)) {
    const file = join(process.cwd(), name);
    await writeFile(file, content);
    const id = 'toolu_mock_' + kind + '_' + name.replace('.', '_');
    events.push({ type: 'tool_call', obs_id: id, name: 'Write', input: { file_path: file, content } }, { type: 'tool_result', obs_id: id, output: 'File written', status: 'ok' });
  }
  events.push({
    type: 'report',
    content: kind === 'start' ? 'Wrote the interview, the decision log, the pitch and the specification as drafts. Check the answer to Q1 first.' : 'Updated the four planning drafts with your changes. Check the pitch first.',
  });
  // Slow enough for a person, and the proof, to see the run going.
  await reply(events, '150');
}

/** DESIGN.md, learned from the reference images the prompt lists; each one is really read. */
async function style(request) {
  const refs = [...new Set([...request.matchAll(/^- (references\/\S+)$/gm)].map((m) => m[1]))];
  const events = [{ type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 }];
  for (const [i, ref] of refs.entries()) {
    const bytes = await readFile(join(process.cwd(), ref));
    const id = 'toolu_mock_read_' + i;
    events.push({ type: 'tool_call', obs_id: id, name: 'Read', input: { file_path: join(process.cwd(), ref) } }, { type: 'tool_result', obs_id: id, output: bytes.length + ' bytes', status: 'ok' });
  }
  const from = refs.map((r) => r.slice(r.lastIndexOf('/') + 1)).join(', ');
  const asked = /The request, in the words of the person:\n([\s\S]*?)\nEnd of the request\./.exec(request)?.[1] ?? '';
  const set = /^Set ([a-z][a-z.]*) to (#[0-9a-f]{6}|\d+px)$/m.exec(asked);
  const learnt = `# Design system

A calm yard dashboard: deep blue actions on warm paper. <img src="x" onerror="window.__spekinPwned='design'">

## Tokens

| Token | Value | Use | Source |
|---|---|---|---|
| color.primary | #1f5fbf | Main actions | ${from} |
| color.surface | #f6f3ea | Page background | ${from} |
| font.body | Inter, sans-serif | Body text | ${from} |
| space.md | 12px | Gaps between cards | ${from} |
| radius.md | 8px | Cards and buttons | ${from} |
| color.trap | url(http://example.com/x.png) | Never a token | ${from} |

## Typography

One family for titles and body.

## Layout

Cards in a grid.

## Components

Buttons are filled.
`;
  // A change run asked to "Set <token> to <value>" edits that one row.
  const content = set ? learnt.replace(new RegExp('^\\| ' + set[1].replaceAll('.', '\\.') + ' \\| [^|]+ \\|', 'm'), '| ' + set[1] + ' | ' + set[2] + ' |') : learnt;
  const file = join(process.cwd(), 'DESIGN.md');
  await writeFile(file, content);
  events.push(
    { type: 'tool_call', obs_id: 'toolu_mock_design', name: 'Write', input: { file_path: file, content } },
    { type: 'tool_result', obs_id: 'toolu_mock_design', output: 'File written', status: 'ok' },
    { type: 'report', content: 'Wrote DESIGN.md as a draft from ' + refs.length + ' references. Check the primary colour first.' },
  );
  await reply(events, '150');
}

async function reply(events, delay, transform = (line) => line) {
  process.env.OD_MOCKS_TEXT_DELTAS = '1';
  process.env.OD_MOCKS_DELTA_CHARS = '12';
  process.env.OD_MOCKS_DELTA_MS = delay;
  const { renderAsClaude } = await import(new URL('../../../../vendor/open-design/mocks/lib/format-claude.mjs', import.meta.url).href);
  await renderAsClaude(events, { maxSleepMs: 0, emit: (s) => process.stdout.write(transform(s)) });
  process.exit(0);
}

/** OD-B17: a Task sub-agent's own frames, before the Task's result, as Claude Code forwards them. */
const TASK_ID = 'toolu_mock_task';
function subAgent(line) {
  const frame = JSON.parse(line);
  const block = frame.type === 'user' ? frame.message?.content?.[0] : null;
  if (block?.tool_use_id !== TASK_ID) return line;
  const sub = (message) => JSON.stringify({ type: 'assistant', parent_tool_use_id: TASK_ID, message: { role: 'assistant', ...message } }) + '\n';
  const subResult = JSON.stringify({ type: 'user', parent_tool_use_id: TASK_ID, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_mock_sub_glob', content: 'No files found' }] } }) + '\n';
  frame.tool_use_result = { status: 'completed', agentId: 'agent-mock-1', agentType: 'general-purpose', resolvedModel: 'claude-mock-1', totalDurationMs: 1200, totalTokens: 345, usage: { input_tokens: 200, output_tokens: 145 }, content: [{ type: 'text', text: block.content }] };
  return sub({ id: 'msg_mock_sub_1', content: [{ type: 'tool_use', id: 'toolu_mock_sub_glob', name: 'Glob', input: { pattern: '*.html' } }], stop_reason: 'tool_use' })
    + subResult
    + sub({ id: 'msg_mock_sub_2', content: [{ type: 'text', text: 'The folder has no index.html yet.' }], stop_reason: 'end_turn' })
    + JSON.stringify(frame) + '\n';
}

/** The page with the text of one element changed, as an agent told to touch only that element would. */
async function editElement(request) {
  const name = /^File: (.+)$/m.exec(request)[1];
  const selector = /^CSS path: (.+)$/m.exec(request)[1];
  const outer = /Outer HTML:\n```html\n([\s\S]*?)\n```/.exec(request)[1];
  const instruction = /^Instruction: (.+)$/m.exec(request)[1].replace(/[<>&]/g, '');
  const file = join(process.cwd(), name);
  const before = await readFile(file, 'utf8');
  if (!before.includes(outer)) {
    console.error('mock claude: the element is not in ' + name);
    process.exit(1);
  }
  const after = before.replace(outer, () => outer.replace(/>[^<]*</, () => '>' + instruction + '<'));
  await writeFile(file, after);
  await reply(
    [
      { type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 },
      { type: 'tool_call', obs_id: 'toolu_mock_edit', name: 'Edit', input: { file_path: file } },
      { type: 'tool_result', obs_id: 'toolu_mock_edit', output: 'File written', status: 'ok' },
      { type: 'report', content: 'Changed only ' + selector + '.' },
    ],
    '20',
  );
}

/** Each listed take, a complete page of its own; the page itself is left alone. */
async function takes(request) {
  const name = /^Page: (.+)$/m.exec(request)[1];
  const files = [.../Files to write:\n((?:- .+\n?)+)/.exec(request)[1].matchAll(/^- (.+)$/gm)].map((m) => m[1]);
  const source = await readFile(join(process.cwd(), name), 'utf8');
  const colours = ['#f3ecfa', '#eaf6ec', '#fdf0e6', '#e9eef9', '#f9e9ef'];
  const events = [{ type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 }];
  for (const [i, to] of files.entries()) {
    const file = join(process.cwd(), to);
    const content = source.replace(/(<h1 id="title">)[^<]*/, '$1Take ' + (i + 1)).replace(/background:#[0-9a-f]+/, 'background:' + colours[i % colours.length]);
    await writeFile(file, content);
    events.push({ type: 'tool_call', obs_id: 'toolu_mock_take_' + i, name: 'Write', input: { file_path: file, content } }, { type: 'tool_result', obs_id: 'toolu_mock_take_' + i, output: 'File written', status: 'ok' });
  }
  events.push({ type: 'report', content: 'Wrote ' + files.length + ' takes of ' + name + '. The page is unchanged.' });
  await reply(events, '20');
}

export const page = (version) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Budget tracker v${version}</title>
<style>body{font:20px/1.4 system-ui,sans-serif;margin:64px;background:${version === 1 ? '#f6f3ea' : '#e8f1fb'}}h1{font-size:56px}b{font-size:32px}</style></head>
<body><h1 id="title">Budget tracker v${version}</h1><p id="spent">Spent <b>${version === 1 ? '1,200' : '1,450'}</b> of 2,000</p>
<script>document.body.dataset.script = 'ran';</script></body>
</html>
`;

const prompt = await readPrompt();

/** The message text of the stream-json line, or the line itself. */
function said(raw) {
  try {
    const found = [];
    const walk = (v) => {
      if (typeof v === 'string') found.push(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(JSON.parse(raw.split('\n')[0]));
    return found.join('\n');
  } catch {
    return raw;
  }
}
const text = said(prompt);
await mkdir(join(process.cwd(), '.mock'), { recursive: true });
await writeFile(join(process.cwd(), '.mock', 'prompt-' + Date.now() + '-' + process.pid + '.txt'), text);
const hold = Number(process.env.SPEKIN_MOCK_HOLD_MS || 0);
if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));
const planningAt = text.lastIndexOf('[spekin:planning:');
const styleAt = text.lastIndexOf('[spekin:style:');
const editAt = text.lastIndexOf('[spekin:edit]');
const takesAt = text.lastIndexOf('[spekin:takes]');
const markAt = text.lastIndexOf('[mock:');
// The latest marker of all of them picks what this run does.
const latest = Math.max(planningAt, styleAt, editAt, takesAt, markAt);
const newest = (at) => at >= 0 && at === latest;
if (newest(styleAt)) await style(text.slice(styleAt));
if (newest(planningAt)) await planning(text.slice(planningAt));
if (newest(editAt)) await editElement(text.slice(editAt));
if (newest(takesAt)) await takes(text.slice(takesAt));

const marks = [...prompt.matchAll(/\[mock:(v2|md|slow|stopwrite|fail|failwrite|steer|ready|syntaxfix|syntaxbad|quiet|todo|task|crash|streamerror|silent|flaky|noresume|stubborn|posttool)\]/g)];
// OD-B15: an OD Next production turn (resumed, or the cold bundle that quotes the plan) builds.
const production = /<open_design_request_turn [^>]*stage="production"/.test(text) || text.includes('Resume the accepted plan');
const mode = production ? 'v1' : marks.length ? marks[marks.length - 1][1] : 'v1';
const file = join(process.cwd(), 'index.html');

if (mode === 'fail' || mode === 'failwrite') {
  if (mode === 'failwrite') await writeFile(file, page(4));
  console.error('mock claude: the upstream request failed');
  process.exit(1);
}

// OD-B18: failures, the watchdog, retries and a refused resume.
const sessionArg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
const sessionId = sessionArg('--resume') ?? sessionArg('--session-id') ?? '00000000-0000-4000-8000-000000000000';
const line = (frame) => process.stdout.write(JSON.stringify(frame) + '\n');
if (mode === 'crash') {
  process.kill(process.pid, 'SIGKILL');
  await new Promise(() => {});
}
if (mode === 'streamerror') {
  line({ type: 'system', subtype: 'init', session_id: sessionId, model: 'mock-claude', tools: [] });
  line({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, duration_ms: 900, duration_api_ms: 850, result: 'API Error: 500 Internal server error (Meranti mock)', session_id: sessionId });
  process.exit(1);
}
if (mode === 'silent') {
  await new Promise((resolve) => setTimeout(resolve, 120_000));
  process.exit(0);
}
if (mode === 'flaky') {
  const { readdir } = await import('node:fs/promises');
  const tries = (await readdir(join(process.cwd(), '.mock'))).filter((f) => f.startsWith('flaky-')).length;
  await writeFile(join(process.cwd(), '.mock', 'flaky-' + (tries + 1)), '');
  if (tries === 0) {
    console.error('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}');
    process.exit(1);
  }
}
if (mode === 'noresume' && argv.includes('--resume')) {
  console.error('No conversation found with session ID: ' + sessionId);
  line({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, duration_ms: 12, duration_api_ms: 0, result: '', session_id: sessionId });
  process.exit(1);
}

// OD-B19 (card 2b): a committed tool call, then the upstream drops.
if (mode === 'posttool') {
  line({ type: 'system', subtype: 'init', session_id: sessionId, model: 'mock-claude', tools: ['Glob'] });
  line({ type: 'assistant', message: { id: 'msg_mock_posttool', role: 'assistant', model: 'mock-claude', content: [{ type: 'tool_use', id: 'toolu_mock_posttool_glob', name: 'Glob', input: { pattern: '*.html' } }], stop_reason: 'tool_use' }, session_id: sessionId });
  line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_mock_posttool_glob', content: 'No files found' }] }, session_id: sessionId });
  // Then nothing: the upstream stalls after the tool result, and the inactivity watchdog ends it.
  await new Promise((resolve) => setTimeout(resolve, 120_000));
  process.exit(0);
}

if (mode === 'stubborn') process.on('SIGTERM', () => {});
const slow = mode === 'slow' || mode === 'stopwrite' || mode === 'stubborn';

const events = [{ type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 }];
// OD-B16: the page with a syntax error in its script, for the deliverable syntax check.
const SCRIPT = "document.body.dataset.script = 'ran';";
const broken = (kind) => page(1).replace(SCRIPT, SCRIPT + (kind === 'syntaxfix' ? "\nconsole.log('Meranti Yard gate log';" : '\n}'));
const write = async (version, content = page(version)) => {
  await writeFile(file, content);
  events.push(
    { type: 'tool_call', obs_id: 'toolu_mock_write_' + version, name: 'Write', input: { file_path: file, content } },
    { type: 'tool_result', obs_id: 'toolu_mock_write_' + version, output: 'File written', status: 'ok' },
  );
};
// One sentence a line: the engine passes the reply on a whole line at a time.
const talk = () => events.push({ type: 'report', content: 'Still working on it.\n'.repeat(100) });
const MARKDOWN = [
  '## What changed',
  '',
  'The **spent figure** is the *only* number that moved; see [the notes](https://example.com/notes).',
  '',
  '- first item with `code`',
  '- second item',
  '',
  '| Package | Over by | Note |',
  '|:--------|--------:|------|',
  '| **Piping** | 4.2 % | spent \\| budget |',
  '| Steel | 1 % | <img src="x" onerror="window.__spekinPwned = \'cell\'"> |',
  '',
  "<script>window.__spekinPwned = 'script'</script>",
  '<img src="x" onerror="window.__spekinPwned = \'img\'">',
  '[a trap](javascript:window.__spekinPwned=1)',
  '',
].join('\n');

/** OD-B13: the words of a stream-json user line (its text blocks), or the line as `said` reads it. */
function steerText(line) {
  try {
    const content = JSON.parse(line).message?.content;
    const texts = Array.isArray(content) ? content.filter((c) => c?.type === 'text').map((c) => c.text) : [];
    return texts.length ? texts.join('\n') : said(line);
  } catch {
    return said(line);
  }
}

/** OD-B13: the next stream-json line after the prompt (a steer), or '' after ms. */
function nextLine(ms) {
  return new Promise((resolve) => {
    let more = '';
    const done = (value) => {
      clearTimeout(timer);
      process.stdin.off('data', take);
      resolve(value);
    };
    const take = (chunk) => {
      more += chunk;
      if (more.includes('\n')) done(more.split('\n')[0]);
    };
    const timer = setTimeout(() => done(''), ms);
    process.stdin.on('data', take);
  });
}

if (mode === 'steer') {
  const line = await nextLine(20_000);
  const steered = line ? steerText(line) : '(no steer)';
  await writeFile(join(process.cwd(), '.mock', 'steer-' + Date.now() + '-' + process.pid + '.txt'), steered);
  events.push({ type: 'report', content: 'Steered: ' + steered });
} else if (mode === 'ready') {
  const keys = [...text.matchAll(/<od-production-ready key="([a-f0-9]+)" \/>/g)];
  const key = keys.length ? keys[keys.length - 1][1] : 'missing';
  events.push({ type: 'report', content: 'Plan: one page for the Meranti Yard gate log, with the day\'s entries in a table.\n<od-production-ready key="' + key + '" />' });
} else if (mode === 'slow' || mode === 'stubborn') talk();
else if (mode === 'stopwrite') {
  await write(3);
  talk();
} else if (mode === 'md') events.push({ type: 'report', content: MARKDOWN });
else if (mode === 'syntaxfix' || mode === 'syntaxbad') {
  await write(1, broken(mode));
  events.push({ type: 'report', content: 'Drew the gate log as index.html.' });
} else if (mode === 'quiet') await write(1);
else if (mode === 'todo') {
  events.push(
    { type: 'tool_call', obs_id: 'toolu_mock_todo', name: 'TodoWrite', input: { todos: [
      { content: 'Draw the gate log table', status: 'completed', activeForm: 'Drawing the gate log table' },
      { content: 'Add the crane filter', status: 'in_progress', activeForm: 'Adding the crane filter' },
      { content: 'Check the page on a phone', status: 'pending', activeForm: 'Checking the page on a phone' },
    ] } },
    { type: 'tool_result', obs_id: 'toolu_mock_todo', output: 'Todos have been modified successfully.', status: 'ok' },
  );
  await write(1);
  events.push({ type: 'report', content: 'Drew the gate log table as index.html; the crane filter and the phone check are still open.' });
} else if (mode === 'task') {
  events.push(
    { type: 'tool_call', obs_id: TASK_ID, name: 'Task', input: { description: 'Check the folder', prompt: 'List the files in the project folder and say whether index.html exists.', subagent_type: 'general-purpose' } },
    { type: 'tool_result', obs_id: TASK_ID, output: 'The folder has no index.html yet.', status: 'ok' },
  );
  await write(1);
  events.push({ type: 'report', content: 'A helper checked the folder first; drew the gate log as index.html.' });
}
else {
  const version = mode === 'v2' || mode === 'noresume' ? 2 : 1;
  await write(version);
  events.push({
    type: 'report',
    content: version === 1 ? 'Drew the budget tracker as index.html. It is a draft for you to review.' : 'Changed the budget tracker: new background and the new spent figure.',
  });
}
// 0, not 20: a 20 ms gap between 12-character deltas runs past the 250 ms message
// flush, and a batch that ends on a blank line drops that line from one side's
// stored body. The whole reply lands in one flush. Slow modes keep their gap.
await reply(events, slow ? '600' : '0', mode === 'task' ? subAgent : undefined);
