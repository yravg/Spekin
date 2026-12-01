// OD-B8: the made-up data folder the "runs" parity cases are replayed on (tools/parity/runs-data.json):
// the engine's run folders and the rows of its database that a run's status reads, as the engine
// left them while the cases were recorded (tools/parity/runs-record.mjs). Prompt texts are replaced:
// no answer shows them, and only their hashes are checked. Needs Node's own SQLite (22.13 or later).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const RUNS_DATA = fileURLToPath(new URL('./runs-data.json', import.meta.url));

/** The tables whose rows go into the data; every other table is made empty. */
const KEPT = ['projects', 'conversations', 'messages', 'message_event_batches', 'strategy_task_executions', 'strategy_task_runs', 'strategy_task_observation_delivery'];

const PROMPT = '[prompt text left out]';
const hash = (text) => createHash('sha256').update(text).digest('hex');

/** A row without the composed prompts, its hashes made to match what is left. */
export function withoutPrompts(table, row) {
  if (table === 'strategy_task_runs') {
    return { ...row, final_text: PROMPT, final_text_utf8_bytes: Buffer.byteLength(PROMPT), final_text_sha256: hash(PROMPT), cold_start_final_text_json: null, resume_final_text_json: null };
  }
  if (table === 'strategy_task_executions') {
    return { ...row, prompt_bundle_text: PROMPT, prompt_bundle_utf8_bytes: Buffer.byteLength(PROMPT), prompt_bundle_sha256: hash(PROMPT), plan_contract_json: null, plan_contract_hash: null };
  }
  return row;
}

/** Read the engine's data folder `od` into the data kept in git; `redact` takes private text out. */
export function snapshot(od, redact) {
  const db = new DatabaseSync(join(od, 'app.sqlite'));
  const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name").all();
  const rows = Object.fromEntries(
    KEPT.map((table) => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all().map((row) => redact(withoutPrompts(table, { ...row })))]),
  );
  db.close();
  const runs = Object.fromEntries(
    readdirSync(join(od, 'runs'))
      .sort()
      .map((id) => {
        const read = (name) => {
          try {
            return redact(readFileSync(join(od, 'runs', id, name), 'utf8'));
          } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
          }
        };
        return [id, { state: read('state.json'), events: read('events.jsonl') }];
      }),
  );
  return { schema: tables.map((t) => t.sql), rows, runs };
}

/** Write the data folder under `data` (SPEKIN_DATA), its <data> and <repo> marks put back. */
export function writeRunsData(data, repo, kept = JSON.parse(readFileSync(RUNS_DATA, 'utf8'))) {
  const od = join(data, 'od');
  mkdirSync(od, { recursive: true });
  const here = (value) => (typeof value === 'string' ? value.replaceAll('<data>', data).replaceAll('<repo>', repo) : value);
  const db = new DatabaseSync(join(od, 'app.sqlite'));
  db.exec('PRAGMA foreign_keys = OFF');
  for (const sql of kept.schema) db.exec(sql);
  for (const [table, rows] of Object.entries(kept.rows)) {
    for (const row of rows) {
      const names = Object.keys(row);
      db.prepare('INSERT INTO ' + table + ' (' + names.join(', ') + ') VALUES (' + names.map(() => '?').join(', ') + ')').run(...names.map((name) => here(row[name])));
    }
  }
  db.close();
  for (const [id, files] of Object.entries(kept.runs)) {
    const folder = join(od, 'runs', id);
    mkdirSync(folder, { recursive: true });
    if (files.state !== null) writeFileSync(join(folder, 'state.json'), here(files.state));
    if (files.events !== null) writeFileSync(join(folder, 'events.jsonl'), here(files.events));
  }
}
