// S64 organiser: pure text rules the view draws from a scan or a run. No React, no fetch.
import type { OrganiseJob, OrganiseScan } from '@spekin/contracts';

export type Tone = 'ok' | 'warn' | 'bad' | 'inf' | 'mute';

/** Split text on `code` spans: odd parts are code. */
export const spans = (text: string): string[] => text.split('`');

export const scoreTone = (score: number): Tone => (score >= 90 ? 'ok' : score >= 70 ? 'inf' : 'warn');

export const riskPill = (risk: string): [Tone, string] => (risk === 'high' ? ['bad', 'High'] : risk === 'med' ? ['warn', 'Med'] : ['ok', 'Low']);

export const plural = (n: number, one: string, many = one + 's') => (n === 1 ? '1 ' + one : n + ' ' + many);

/** The four steps by short name, for the pill and the inspector. */
export const STEP_SHORT = ['Move files', 'Update imports', 'Run tests & build', 'Local commit'];
export const STEP_ING = ['Moving files', 'Updating imports', 'Running tests & build', 'Committing locally'];
export const STEP_ICON = ['layers', 'spark', 'req', 'lock'] as const;

export interface TestCounts {
  passed: number;
  failed: number;
  total: number;
}

/** Passed / failed counts from vitest, jest, node --test or cargo test output. */
export function testCounts(text: string): TestCounts | null {
  let m = /Tests:?\s+(?:(\d+) failed,\s*)?(\d+) passed(?:,\s*(\d+) total|\s*\((\d+)(?: total)?\))?/.exec(text);
  if (m) {
    const failed = Number(m[1] ?? 0);
    const passed = Number(m[2]);
    const total = Number(m[3] ?? m[4] ?? passed + failed);
    return { passed, failed, total };
  }
  m = /[#ℹ] pass (\d+)[\s\S]*?[#ℹ] fail (\d+)/.exec(text);
  if (m)
    return {
      passed: Number(m[1]),
      failed: Number(m[2]),
      total: Number(m[1]) + Number(m[2]),
    };
  const cargo = [...text.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)];
  if (cargo.length) {
    const passed = cargo.reduce((a, c) => a + Number(c[1]), 0);
    const failed = cargo.reduce((a, c) => a + Number(c[2]), 0);
    return { passed, failed, total: passed + failed };
  }
  return null;
}

/** The test runner a command's output names, or the command itself. */
export function runnerName(output: string, command: string): string {
  if (/vitest/i.test(output)) return 'vitest';
  if (/\bjest\b/i.test(output)) return 'jest';
  if (/test result:/.test(output)) return 'cargo test';
  if (/[#ℹ] pass \d+/.test(output)) return 'node --test';
  return command;
}

/** `npm test · exit 0 · 3.1 s` -> { cmd, code, secs }. */
export function gateResult(line: string): {
  cmd: string;
  code: number;
  secs: string;
} {
  const [cmd = '', exit = '', secs = ''] = line.split(' · ');
  return {
    cmd,
    code: Number(exit.replace('exit ', '')),
    secs: secs.replace(' s', ''),
  };
}

export const isBuild = (cmd: string) => cmd.includes('build');

/** The failed step's short line: `1 test failed · aborted`, else the exit code. */
export function failSummary(job: OrganiseJob): string {
  if (job.state === 'cancelled') return 'Cancelled · rolled back';
  const counts = testCounts(job.output);
  if (job.step === 3 && counts && counts.failed > 0) return plural(counts.failed, 'test') + ' failed · aborted';
  const exit = /exit code (-?\d+)/.exec(job.failed);
  return (exit ? 'exit code ' + exit[1] : job.failed || 'failed') + ' · aborted';
}

/** The blocked banner's first sentence. */
export function blockedTitle(job: OrganiseJob): string {
  if (job.state === 'cancelled') return 'Cancelled — rolled back automatically.';
  if (job.step === 3) return (isBuild(job.failed) ? 'The build failed' : 'Tests failed') + ' after moving files — rolled back automatically.';
  return 'Step ' + job.step + ' (' + STEP_SHORT[job.step - 1] + ') failed — rolled back automatically.';
}

/** The last log line without its clock: the rollback line. */
export function rollbackLine(job: OrganiseJob): string {
  const last = [...job.log].reverse().find((l) => l.includes('[rollback]')) ?? '';
  return last.replace(/^\[\d\d:\d\d:\d\d\] /, '');
}

/** What the plan header says about the selection. */
export function selectionLine(scan: OrganiseScan, selected: Set<string>): string {
  const n = scan.moves.filter((m) => selected.has(m.from)).length;
  const imports = scan.moves.filter((m) => selected.has(m.from)).reduce((a, m) => a + m.imports, 0);
  const tree = !scan.git.repo ? 'not a git repository' : scan.git.clean ? 'working tree clean' : plural(scan.git.dirty, 'uncommitted change');
  return n + ' of ' + scan.moves.length + ' selected · ' + plural(imports, 'import path') + ' · ' + tree;
}

/** Why Approve is off, or null when it is on. */
export function applyBlocker(scan: OrganiseScan, selectedCount: number): string | null {
  if (!scan.git.repo) return 'Not a git repository: a failed apply could not be rolled back.';
  if (!scan.git.branch) return 'Not on a branch: check out a branch first.';
  if (!scan.git.clean) return 'Commit or stash changes first: ' + plural(scan.git.dirty, 'uncommitted change') + ' in the folder, and a rollback must never discard your work.';
  if (!scan.gate.commands.length) return 'No test or build command found (package.json scripts.test / scripts.build, Cargo.toml): apply needs one to prove the moves.';
  if (!selectedCount) return 'Select at least one move.';
  return null;
}

/** The move to uncheck after a rollback: the one the output names, else the one with most imports. */
export function moveToExclude(job: OrganiseJob, scan: OrganiseScan, selected: Set<string>): string | null {
  if (job.suspect && selected.has(job.suspect)) return job.suspect;
  const pick = scan.moves.filter((m) => selected.has(m.from)).sort((a, b) => b.imports - a.imports)[0];
  return pick ? pick.from : null;
}
