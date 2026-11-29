// A deterministic claude CLI for the live proofs (card OD-A3). It speaks claude's stream-json with
// OpenDesign's own mock renderer (vendor/open-design/mocks/lib/format-claude.mjs, zero tokens) and,
// unlike OpenDesign's replay mocks, writes the file it says it wrote, so the artifact path is real.
// The latest marker in the prompt picks the behaviour:
//   (none)             write index.html, version 1
//   [mock:v2]          rewrite index.html, version 2
//   [mock:md]          answer in Markdown with raw HTML in it, write nothing
//   [mock:slow]        talk for a minute, write nothing (for Stop)
//   [mock:stopwrite]   rewrite index.html, version 3, then talk for a minute (for Stop)
//   [mock:fail]        exit 1 with an error on stderr, write nothing
//   [mock:failwrite]   rewrite index.html, version 4, then exit 1
import { writeFile } from 'node:fs/promises';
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
  console.log('Usage: claude -p [options]\n  --input-format\n  --output-format\n  --include-partial-messages\n  --add-dir\n  --permission-mode');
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

export const page = (version) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Budget tracker v${version}</title>
<style>body{font:20px/1.4 system-ui,sans-serif;margin:64px;background:${version === 1 ? '#f6f3ea' : '#e8f1fb'}}h1{font-size:56px}b{font-size:32px}</style></head>
<body><h1 id="title">Budget tracker v${version}</h1><p id="spent">Spent <b>${version === 1 ? '1,200' : '1,450'}</b> of 2,000</p>
<script>document.body.dataset.script = 'ran';</script></body>
</html>
`;

const prompt = await readPrompt();
const marks = [...prompt.matchAll(/\[mock:(v2|md|slow|stopwrite|fail|failwrite)\]/g)];
const mode = marks.length ? marks[marks.length - 1][1] : 'v1';
const file = join(process.cwd(), 'index.html');

if (mode === 'fail' || mode === 'failwrite') {
  if (mode === 'failwrite') await writeFile(file, page(4));
  console.error('mock claude: the upstream request failed');
  process.exit(1);
}

const slow = mode === 'slow' || mode === 'stopwrite';
process.env.OD_MOCKS_TEXT_DELTAS = '1';
process.env.OD_MOCKS_DELTA_CHARS = '12';
process.env.OD_MOCKS_DELTA_MS = slow ? '600' : '20';
const { renderAsClaude } = await import(new URL('../../../../vendor/open-design/mocks/lib/format-claude.mjs', import.meta.url).href);

const events = [{ type: 'meta', model: 'mock-claude', total_tokens: 2400, duration_ms: 1000 }];
const write = async (version) => {
  await writeFile(file, page(version));
  events.push(
    { type: 'tool_call', obs_id: 'toolu_mock_write_' + version, name: 'Write', input: { file_path: file, content: page(version) } },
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
  "<script>window.__spekinPwned = 'script'</script>",
  '<img src="x" onerror="window.__spekinPwned = \'img\'">',
  '[a trap](javascript:window.__spekinPwned=1)',
  '',
].join('\n');

if (mode === 'slow') talk();
else if (mode === 'stopwrite') {
  await write(3);
  talk();
} else if (mode === 'md') events.push({ type: 'report', content: MARKDOWN });
else {
  const version = mode === 'v2' ? 2 : 1;
  await write(version);
  events.push({
    type: 'report',
    content: version === 1 ? 'Drew the budget tracker as index.html. It is a draft for you to review.' : 'Changed the budget tracker: new background and the new spent figure.',
  });
}
await renderAsClaude(events, { maxSleepMs: 0 });
process.exit(0);
