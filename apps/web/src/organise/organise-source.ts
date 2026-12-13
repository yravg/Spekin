// S64 Codebase organiser (Item 75, approved 13 Dec 2026): where the organiser's data comes from.
// Live mode calls the Rust routes (crates/spekin-server/src/organise.rs); sample mode answers the
// board's own sample (docs/design/spekin-canvas/boards-organiser.mjs) so the state gate can reach
// all five states. Sample switches, like ?sim=offline on S35: ?sim=organise-clean (clean),
// ?sim=organise-fail (step 3 fails and rolls back), ?sim=organise-hold (apply stays at step 2).
import type { GitAction, OrganiseApplyRequest, OrganiseDiff, OrganiseJob, OrganiseScan } from '@spekin/contracts';
import { applyOrganise, cancelOrganise, fetchOrganiseDiff, fetchOrganiseJob, revertOrganise, scanOrganise } from '../data/api';
import { dataMode } from '../data/source';
import { SAMPLE_APPLYING, SAMPLE_BLOCKED, SAMPLE_CLEAN, SAMPLE_DIFF, SAMPLE_DONE, SAMPLE_PLAN } from './organise-sample';

export interface OrganiseSource {
  scan(id: string): Promise<OrganiseScan>;
  apply(id: string, request: OrganiseApplyRequest): Promise<OrganiseJob>;
  status(id: string): Promise<OrganiseJob | null>;
  cancel(id: string): Promise<OrganiseJob>;
  diff(id: string, commit: string): Promise<OrganiseDiff>;
  revert(id: string, commit: string): Promise<GitAction>;
}

export const liveOrganise = (): OrganiseSource => ({
  scan: (id) => scanOrganise(id),
  apply: (id, request) => applyOrganise(id, request),
  status: (id) => fetchOrganiseJob(id),
  cancel: (id) => cancelOrganise(id),
  diff: (id, commit) => fetchOrganiseDiff(id, commit),
  revert: (id, commit) => revertOrganise(id, commit),
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** How long the sample run stays at step 2 before it finishes. */
export const SAMPLE_RUN_MS = 2500;

export function sampleOrganise(sim: () => string | null = () => new URLSearchParams(window.location.search).get('sim')): OrganiseSource {
  let started = 0;
  let cancelled = false;
  let reverted = false;
  const finished = (): OrganiseJob => {
    if (cancelled)
      return {
        ...clone(SAMPLE_BLOCKED),
        state: 'cancelled',
        failed: 'Cancelled',
        hint: 'You cancelled the run; the folder was reset before anything was committed.',
      };
    return clone(sim() === 'organise-fail' ? SAMPLE_BLOCKED : SAMPLE_DONE);
  };
  return {
    async scan() {
      if (sim() === 'organise-clean') return clone(SAMPLE_CLEAN);
      const plan = clone(SAMPLE_PLAN);
      if (reverted) plan.git.ahead = 0;
      return plan;
    },
    async apply(_id, request) {
      if (!request.moves.length) throw new Error('select at least one move to apply');
      started = Date.now();
      cancelled = false;
      const job = clone(SAMPLE_APPLYING);
      job.moves = request.moves.length;
      return job;
    },
    async status() {
      if (!started) return null;
      if (cancelled || (sim() !== 'organise-hold' && Date.now() - started >= SAMPLE_RUN_MS)) return finished();
      return clone(SAMPLE_APPLYING);
    },
    async cancel() {
      cancelled = true;
      return finished();
    },
    async diff(_id, commit) {
      return { ...clone(SAMPLE_DIFF), commit };
    },
    async revert() {
      reverted = true;
      started = 0;
      return {
        ok: true,
        code: 0,
        output: '[main 5d0b7a1] Revert "refactor: organise modules per mattpo-mode"',
      };
    },
  };
}

export const organiseSource = (): OrganiseSource => (dataMode() === 'api' ? liveOrganise() : sampleOrganise());
