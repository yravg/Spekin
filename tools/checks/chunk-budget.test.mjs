import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkChunkBudget } from './chunk-budget.mjs';

test('passes when all emitted .js chunks are at or below the 500 kB budget', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spk-chunks-ok-'));
  try {
    writeFileSync(join(dir, 'index-abc.js'), Buffer.alloc(413_440, 0x61));
    writeFileSync(join(dir, 'LivingVisionScreen-def.js'), Buffer.alloc(30_110, 0x61));
    writeFileSync(join(dir, 'index-abc.css'), Buffer.alloc(600_000, 0x61));
    const res = checkChunkBudget(dir);
    assert.equal(res.ok, true);
    assert.equal(res.entries.length, 2);
    assert.equal(res.oversized.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fails when any .js chunk exceeds 500 kB or when no .js chunks exist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spk-chunks-bad-'));
  try {
    assert.equal(checkChunkBudget(dir).ok, false);
    writeFileSync(join(dir, 'monolith.js'), Buffer.alloc(500_001, 0x61));
    const res = checkChunkBudget(dir);
    assert.equal(res.ok, false);
    assert.equal(res.oversized.length, 1);
    assert.match(res.reason, /monolith\.js/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
