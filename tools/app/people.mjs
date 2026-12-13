#!/usr/bin/env node
// Who may sign in to Spekin from another device (Clausarium's per-person method): e-mail and passcode.
// S62 (13 Dec 2026): the owner does this in the app (Settings, People and access, /settings/people); this
// command stays as a fallback over the same file. A reset or a disable ends that person's sessions.
// The file is $SPEKIN_DATA/people.json (default ~/.spekin), mode 0600, never in git. It holds a random
// secret and, per person, HMAC-SHA256(secret, passcode): never the passcode. The web server reads it on
// every request, so a reset, disable or remove signs that person out at once.
//
//   npm run people -- add <email>       new person; prints a passcode once
//   npm run people -- reset <email>     new passcode, printed once; old sign-ins stop working
//   npm run people -- set <email>       passcode read from stdin (12+ characters)
//   npm run people -- disable|enable|remove <email>
//   npm run people -- list
import { randomBytes, createHmac } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const peopleFile = (env = process.env) => join(env.SPEKIN_DATA ? resolve(env.SPEKIN_DATA) : join(homedir(), '.spekin'), 'people.json');
export const passcodeHash = (secret, passcode) => createHmac('sha256', secret).update(passcode).digest('hex');
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** 4 groups of 5 from 31 letters and digits: about 99 bits. */
export const newPasscode = () => {
  const bytes = randomBytes(20);
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]);
  return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
};
const EMAIL = /^[^@\s]+@[^@\s]+$/;

export function load(file) {
  if (!existsSync(file)) return { secret: randomBytes(32).toString('base64url'), users: [] };
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof data.secret !== 'string' || !Array.isArray(data.users)) throw new Error(file + ' is not a Spekin people file');
  return data;
}

export function save(file, data) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp-' + process.pid;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Apply one command to the data; returns { data, say, passcode? }. Pure apart from randomness. */
export function apply(data, cmd, email, given) {
  const who = (email ?? '').trim().toLowerCase();
  const find = () => data.users.find((u) => u.email === who);
  if (cmd === 'list') return { data, say: data.users.map((u) => `${u.email}${u.disabled ? ' (disabled)' : ''}`).join('\n') || '(nobody)' };
  if (!EMAIL.test(who)) throw new Error('give an e-mail address');
  if (cmd === 'add') {
    if (find()) throw new Error(who + ' is already there (use reset)');
    const passcode = given ?? newPasscode();
    const users = [...data.users, { id: randomBytes(6).toString('base64url'), email: who, hash: passcodeHash(data.secret, passcode) }];
    return { data: { ...data, users }, say: 'added ' + who, passcode };
  }
  const person = find();
  if (!person) throw new Error(who + ' is not there');
  const others = data.users.filter((u) => u !== person);
  if (cmd === 'reset' || cmd === 'set') {
    const passcode = given ?? newPasscode();
    if (passcode.length < 12) throw new Error('a passcode needs 12 or more characters');
    return { data: { ...data, users: [...others, { ...person, hash: passcodeHash(data.secret, passcode), sessions: [] }] }, say: 'new passcode for ' + who, passcode };
  }
  if (cmd === 'disable' || cmd === 'enable') return { data: { ...data, users: [...others, { ...person, disabled: cmd === 'disable', ...(cmd === 'disable' ? { sessions: [] } : {}) }] }, say: cmd + 'd ' + who };
  if (cmd === 'remove') return { data: { ...data, users: others }, say: 'removed ' + who };
  throw new Error('unknown command ' + cmd);
}

async function main() {
  const [cmd = 'list', email] = process.argv.slice(2);
  const file = peopleFile();
  let given;
  if (cmd === 'set') given = readFileSync(0, 'utf8').trim();
  const out = apply(load(file), cmd, email, given);
  if (cmd !== 'list') save(file, out.data);
  console.log(out.say);
  if (out.passcode && cmd !== 'set') console.log('passcode (shown once, give it to that person privately): ' + out.passcode);
  if (cmd !== 'list') console.log('file: ' + file);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('people: ' + e.message);
    process.exit(1);
  });
}
