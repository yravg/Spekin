// The preview bridge scripts the Rust server serves are copies of the engine's own (card OD-B4).
// Run with: node --test tools/parity/preview-bridges.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MARKERS, bridgeDir, bridgeFiles } from './preview-bridges.mjs';
import { engineRoot } from './preview-oracle.mjs';
import { goldenFile, goldenText } from './preview-golden.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const absent = existsSync(engineRoot(root)) ? false : 'vendor/open-design is not checked out (git submodule update --init)';
const committed = (name) => readFileSync(bridgeDir(root) + '/' + name, 'utf8');

test('each committed script carries the marker the server injects it by', () => {
  for (const [name, marker] of Object.entries(MARKERS)) assert.ok(committed(name).includes(marker), name + ' has no ' + marker);
  assert.equal(committed('base-bridge.html').split('__OD_INITIAL_SCOPE__').length, 2, 'one place for the scope');
  assert.deepEqual(readdirSync(bridgeDir(root)).filter((n) => n.endsWith('.html')).sort(), Object.keys(MARKERS).sort());
});

test("the committed scripts are the engine's, byte for byte", { skip: absent }, async () => {
  const files = await bridgeFiles(root);
  assert.deepEqual(Object.keys(files).sort(), Object.keys(MARKERS).sort());
  for (const [name, text] of Object.entries(files)) assert.ok(committed(name) === text, name + ' differs: run node tools/parity/preview-bridges.mjs');
});

test("the committed golden answers are what the engine's own functions give", { skip: absent }, async () => {
  assert.ok(readFileSync(goldenFile(root), 'utf8') === (await goldenText(root)), 'run node tools/parity/preview-golden.mjs');
});
