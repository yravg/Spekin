// The people file behind per-person sign-in: the passcode is never stored, and each change keeps the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, load, save, passcodeHash, newPasscode, peopleFile } from './people.mjs';

test('add stores a hash, not the passcode, and prints a strong passcode once', () => {
  const data = load(join(mkdtempSync(join(tmpdir(), 'spk-ppl-')), 'people.json'));
  assert.ok(data.secret.length >= 32);
  const out = apply(data, 'add', ' Ana@Example.test ');
  assert.match(out.passcode, /^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);
  const ana = out.data.users[0];
  assert.equal(ana.email, 'ana@example.test');
  assert.equal(ana.hash, passcodeHash(data.secret, out.passcode));
  assert.ok(!JSON.stringify(out.data).includes(out.passcode));
  assert.throws(() => apply(out.data, 'add', 'ana@example.test'), /already/);
});

test('reset changes the hash; disable, enable and remove; list', () => {
  let { data } = apply(load('/nonexistent/people.json'), 'add', 'ana@example.test', 'first-passcode-1');
  const before = data.users[0].hash;
  data = apply(data, 'reset', 'ana@example.test').data;
  assert.notEqual(data.users[0].hash, before);
  assert.throws(() => apply(data, 'set', 'ana@example.test', 'short'), /12 or more/);
  data = apply(data, 'disable', 'ana@example.test').data;
  assert.equal(apply(data, 'list').say, 'ana@example.test (disabled)');
  data = apply(data, 'enable', 'ana@example.test').data;
  assert.equal(data.users[0].disabled, false);
  data = apply(data, 'remove', 'ana@example.test').data;
  assert.equal(apply(data, 'list').say, '(nobody)');
  assert.throws(() => apply(data, 'reset', 'nobody@example.test'), /not there/);
  assert.throws(() => apply(data, 'add', 'not-an-email'), /e-mail/);
});

test('saved with mode 0600 under SPEKIN_DATA', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spk-ppl-'));
  const file = peopleFile({ SPEKIN_DATA: dir });
  assert.equal(file, join(dir, 'people.json'));
  save(file, apply(load(file), 'add', 'ana@example.test').data);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).users.length, 1);
  assert.notEqual(newPasscode(), newPasscode());
});
