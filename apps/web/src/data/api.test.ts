import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AddGithubSkillRequest,
  AuditResponse,
  Check,
  Contract,
  ContractsResponse,
  CopySkillRequest,
  DeletedProjectView,
  EditSkillRequest,
  GenUiValidation,
  Manifest,
  ModelCapability,
  Project,
  ProjectEntry,
  Rejection,
  RequestContext,
  Reservation,
  SkillCheckRequest,
  Revision,
  RunEstimate,
  Settlement,
  SettleRunRequest,
  SkillManifest,
  SkillsResponse,
  Stage,
  UpdateCheck,
  UsageSnapshot,
} from '@spekin/contracts';
import fixture from '../../../../fixtures/meranti-yard.json';
import {
  ApiError,
  acceptArtifact,
  acceptProposal,
  addGithubSkill,
  buildHandoffManifest,
  buildProjectContext,
  checkSkillForUpdates,
  checkSkillUpdate,
  copySkill,
  deleteProject,
  editSkill,
  estimateRun,
  fetchAudit,
  fetchContracts,
  fetchDeletedProjects,
  fetchModels,
  fetchPlanning,
  fetchProject,
  fetchSkillHistory,
  fetchSkills,
  fetchSkillsAudit,
  fetchStages,
  fetchUsage,
  rejectProposal,
  rollbackSkill,
  reportPlanning,
  reserveRun,
  restoreProject,
  revertRevision,
  settleRun,
  validateGenUi,
} from './api';
import { SAMPLE_PROJECT_ID, getProject, getStages } from './source';

// The fixture the boards draw is the one the Rust server serves (tools/export-fixtures.mjs).
const PROJECT = fixture.PROJECT as Project;
const STAGES = fixture.STAGES as Stage[];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Mock fetch with one reply and hand back the spy, so tests can check the URL too. */
function mockFetch(reply: Response | (() => Response | Promise<Response>)) {
  const spy = vi.fn(async (..._args: Parameters<typeof fetch>) => (typeof reply === 'function' ? reply() : reply));
  vi.stubGlobal('fetch', spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('API source (IMP-03): the Rust API is the sample', () => {
  it('fetchProject returns exactly what getProject returns for the sample project', async () => {
    const spy = mockFetch(json(PROJECT));

    const fromApi = await fetchProject(SAMPLE_PROJECT_ID);

    expect(fromApi).toEqual(getProject(SAMPLE_PROJECT_ID));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard');
  });

  it('fetchStages returns exactly what getStages returns for the sample project', async () => {
    const spy = mockFetch(json(STAGES));

    const fromApi = await fetchStages(SAMPLE_PROJECT_ID);

    expect(fromApi).toEqual(getStages(SAMPLE_PROJECT_ID));
    expect(fromApi).toHaveLength(8);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/stages');
  });

  it('an unknown project is null, not an empty object (404)', async () => {
    mockFetch(new Response('not found', { status: 404 }));

    await expect(fetchProject('nope')).resolves.toBeNull();
    await expect(fetchStages('nope')).resolves.toBeNull();
  });

  it('bad JSON is a typed error, never a crash', async () => {
    mockFetch(new Response('<html>oops</html>', { status: 200 }));

    const error = await fetchProject(SAMPLE_PROJECT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(SyntaxError);
    expect((error as ApiError).kind).toBe('json');
  });

  it('JSON of the wrong shape is a typed error', async () => {
    mockFetch(json({ name: 'Meranti Yard' }));

    const project = await fetchProject(SAMPLE_PROJECT_ID).catch((e: unknown) => e);
    expect(project).toBeInstanceOf(ApiError);
    expect((project as ApiError).kind).toBe('shape');

    mockFetch(json([{ id: 'planning' }]));
    const stages = await fetchStages(SAMPLE_PROJECT_ID).catch((e: unknown) => e);
    expect(stages).toBeInstanceOf(ApiError);
    expect((stages as ApiError).kind).toBe('shape');
  });

  it('a server error is a typed error carrying the status', async () => {
    mockFetch(new Response('boom', { status: 500 }));

    const error = await fetchProject(SAMPLE_PROJECT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('http');
    expect((error as ApiError).status).toBe(500);
  });

  it('a refused connection is a typed error, not a raw TypeError', async () => {
    mockFetch(() => {
      throw new TypeError('fetch failed');
    });

    const error = await fetchStages(SAMPLE_PROJECT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('network');
  });

  it('an explicit base URL is used for both calls', async () => {
    const spy = mockFetch(json(PROJECT));

    await fetchProject(SAMPLE_PROJECT_ID, { baseUrl: 'http://127.0.0.1:8787' });

    expect(String(spy.mock.calls[0]?.[0])).toBe('http://127.0.0.1:8787/api/projects/meranti-yard');
  });
});

describe('Core API client (IMP-26): typed requests, responses and 4xx errors', () => {
  it('acceptProposal posts to accept and parses Revision; 409 carries server code', async () => {
    const rev: Revision = { n: 15, content: 'R-DASH-019' };
    const spy = mockFetch(json(rev));

    const out = await acceptProposal(SAMPLE_PROJECT_ID, 'P-07');
    expect(out).toEqual(rev);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/proposals/P-07/accept');
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST');

    mockFetch(json({ code: 'proposal_stale', message: 'proposal is against r14' }, 409));
    const err = await acceptProposal(SAMPLE_PROJECT_ID, 'P-07').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe('http');
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe('proposal_stale');
  });

  it('rejectProposal posts reason and parses Rejection', async () => {
    const rej: Rejection = { id: 'P-07', base: 14, reason: 'Too broad' };
    const spy = mockFetch(json(rej));

    const out = await rejectProposal(SAMPLE_PROJECT_ID, 'P-07', 'Too broad');
    expect(out).toEqual(rej);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/proposals/P-07/reject');
    expect(spy.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ reason: 'Too broad' }));
  });

  it('estimateRun, reserveRun and fetchUsage call the ledger routes', async () => {
    const est: RunEstimate = { min: 18, max: 30, reserve: 36 };
    const estSpy = mockFetch(json(est));
    await expect(estimateRun(SAMPLE_PROJECT_ID, est)).resolves.toEqual(est);
    expect(String(estSpy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/runs/estimate');

    const res: Reservation = {
      run_id: 'run-0429',
      person_id: 'user-enrico',
      idempotency_key: 'k-1',
      reserved: 36,
      charged: 0,
      refunded: 0,
      status: 'active',
      source: 'hosted',
    };
    const resSpy = mockFetch(json(res));
    await expect(
      reserveRun(SAMPLE_PROJECT_ID, {
        run_id: 'run-0429',
        person_id: 'user-enrico',
        idempotency_key: 'k-1',
        estimate: est,
      }),
    ).resolves.toEqual(res);
    expect(String(resSpy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/runs/reserve');

    const usage: UsageSnapshot = {
      used: 1240,
      reserved: 36,
      pending: 30,
      committed: 1306,
      cap: 5000,
      left: 3694,
      severity: 'calm',
    };
    const usageSpy = mockFetch(json(usage));
    await expect(fetchUsage(SAMPLE_PROJECT_ID)).resolves.toEqual(usage);
    expect(String(usageSpy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/usage');

    mockFetch(json({ code: 'project_not_found', message: 'unknown' }, 404));
    await expect(fetchUsage('nope')).resolves.toBeNull();
  });

  it('fetchModels returns the ModelCapability list', async () => {
    const models: ModelCapability[] = [
      {
        id: 'claude-sonnet-5-5',
        name: 'Sonnet 5.5',
        provider: 'Anthropic',
        context_tokens: 200000,
        max_output_tokens: 16000,
        image_input: true,
        tools: true,
        price: null,
        availability: 'selected',
      },
    ];
    const spy = mockFetch(json(models));
    await expect(fetchModels()).resolves.toEqual(models);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/models');
  });

  it('validateGenUi returns Ok on 200 and Rejected on 422', async () => {
    const ok: GenUiValidation = {
      status: 'ok',
      card: {
        schema_version: 1,
        id: 'c1',
        title: 'Checklist',
        provenance: 'model_proposal',
        body: null,
        links: [],
        actions: [],
        family: 'checklist',
        items: [],
        summary: null,
      },
    };
    mockFetch(json(ok, 200));
    await expect(validateGenUi({ family: 'checklist' })).resolves.toEqual(ok);

    const rejected: GenUiValidation = {
      status: 'rejected',
      reason: { code: 'privilege_escalation', action: 'deploy' },
    };
    mockFetch(json(rejected, 422));
    await expect(validateGenUi({ family: 'checklist' })).resolves.toEqual(rejected);
  });

  it('checkSkillUpdate posts manifests and policy and returns UpdateCheck', async () => {
    const skill: SkillManifest = {
      id: 'grill-idea',
      title: 'Grill',
      description: 'Stress-test',
      stages: ['planning'],
      source: { kind: 'template' },
      licence: 'MIT',
      notice: null,
      version: '1.0.0',
      reads: ['pitch'],
      proposes: ['decisions'],
      tools: [],
      scripts: [],
      invocation: '/grill-idea',
      body: 'Ask questions.',
    };
    const check: UpdateCheck = {
      skill_id: 'grill-idea',
      from_version: '1.0.0',
      to_version: '1.1.0',
      policy: 'auto',
      decision: { decision: 'apply' },
    };
    const spy = mockFetch(json(check));
    await expect(checkSkillUpdate({ old: skill, new: skill, policy: 'auto' })).resolves.toEqual(check);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/check-update');
  });

  it('buildProjectContext posts chips and returns RequestContext', async () => {
    const ctx: RequestContext = {
      items: [{ artifact_id: 'F-03', revision: 'r6', status: 'accepted', estimated_tokens: 3100 }],
      total_estimated_tokens: 3100,
    };
    const spy = mockFetch(json(ctx));
    await expect(
      buildProjectContext(SAMPLE_PROJECT_ID, {
        chips: [{ artifact_id: 'F-03', revision: 'r6', status: 'accepted', estimated_tokens: 3100 }],
        board: null,
      }),
    ).resolves.toEqual(ctx);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/context');
  });

  it('buildHandoffManifest posts selection and returns Manifest', async () => {
    const manifest: Manifest = {
      manifest_id: 'm-0008',
      spec_rev: 'r14',
      framework: 'React',
      artifacts: [],
      exclusions: [],
      required_inputs: [{ name: 'PRD', status: 'missing', revision: null, label: 'PRD: missing' }],
    };
    const spy = mockFetch(json(manifest));
    await expect(
      buildHandoffManifest(SAMPLE_PROJECT_ID, {
        selection: {
          manifest_id: 'm-0008',
          spec_rev: 'r14',
          framework: 'React',
          items: [{ artifact_id: 'F-01', revision_n: 4 }],
        },
        revisions: null,
        inputs: null,
      }),
    ).resolves.toEqual(manifest);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/handoff/manifest');
  });
});

describe('Audit and restore API client (IMP-31)', () => {
  const entry = {
    seq: 1,
    actor: 'sample-user',
    action: 'reject',
    target_id: 'P-07',
    revision: 'r14',
    reason: 'Too broad',
    at: 1_735_689_600,
    prev_hash: '0'.repeat(64),
    hash: 'a'.repeat(64),
  };
  const projectEntry: ProjectEntry = {
    id: 'meranti-yard',
    project: PROJECT,
    revisions: ['r14'],
    changed_at: 1_735_689_600,
    deleted_at: 1_735_689_600,
  } as unknown as ProjectEntry;

  it('fetchAudit returns entries, the separate head hash and a null error when verified', async () => {
    const audit = { entries: [entry], head_hash: entry.hash, error: null } as unknown as AuditResponse;
    const spy = mockFetch(json(audit));

    await expect(fetchAudit(SAMPLE_PROJECT_ID)).resolves.toEqual(audit);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/audit');

    mockFetch(json({ code: 'project_not_found', message: 'unknown' }, 404));
    await expect(fetchAudit('nope')).resolves.toBeNull();
  });

  it('fetchAudit keeps a typed verify error, never a partial log', async () => {
    const audit = {
      entries: [entry],
      head_hash: 'b'.repeat(64),
      error: { edited: { seq: 1 } },
    } as unknown as AuditResponse;
    mockFetch(json(audit));

    const out = await fetchAudit(SAMPLE_PROJECT_ID);
    expect(out?.error).toEqual({ edited: { seq: 1 } });
    expect(out?.head_hash).toBe('b'.repeat(64));
  });

  it('revertRevision posts the target revision and parses the new Revision', async () => {
    const rev: Revision = { n: 16, content: 'r14 content restored' };
    const spy = mockFetch(json(rev));

    await expect(
      revertRevision(SAMPLE_PROJECT_ID, 'spec', { n: 14, content: 'r14 content restored' }),
    ).resolves.toEqual(rev);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/revisions/spec/revert');
    expect(spy.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ to: { n: 14, content: 'r14 content restored' } }),
    );
  });

  it('settleRun posts the run id and actual spend and parses Settlement', async () => {
    const settlement: Settlement = {
      run_id: 'run-0429',
      idempotency_key: 'k-1',
      reserved: 36,
      charged: 24,
      refunded: 12,
      cancelled: false,
      source: 'hosted',
    };
    const req: SettleRunRequest = { run_id: 'run-0429', actual: 24 };
    const spy = mockFetch(json(settlement));

    await expect(settleRun(SAMPLE_PROJECT_ID, req)).resolves.toEqual(settlement);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/runs/settle');
    expect(spy.mock.calls[0]?.[1]?.body).toBe(JSON.stringify(req));
  });

  it('deleteProject and restoreProject post to their routes and parse ProjectEntry', async () => {
    const delSpy = mockFetch(json(projectEntry));
    await expect(deleteProject(SAMPLE_PROJECT_ID)).resolves.toEqual(projectEntry);
    expect(String(delSpy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/delete');

    const restored = { ...projectEntry, deleted_at: null } as unknown as ProjectEntry;
    const resSpy = mockFetch(json(restored));
    await expect(restoreProject(SAMPLE_PROJECT_ID)).resolves.toEqual(restored);
    expect(String(resSpy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/restore');
  });

  it('a POST with no body still says it is JSON, which the server demands', async () => {
    // A browser sends `Content-Length: 0` with a bodiless POST, and the server refuses any POST
    // with a body header and no JSON content type (415).
    const delSpy = mockFetch(json(projectEntry));
    await deleteProject(SAMPLE_PROJECT_ID);
    const resSpy = mockFetch(json(projectEntry));
    await restoreProject(SAMPLE_PROJECT_ID);
    for (const spy of [delSpy, resSpy]) {
      const init = spy.mock.calls[0]?.[1];
      expect(init?.body).toBeUndefined();
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    }
  });

  it('fetchDeletedProjects lists entries with days_left', async () => {
    const listed: DeletedProjectView[] = [
      { entry: projectEntry, days_left: 27 } as unknown as DeletedProjectView,
    ];
    const spy = mockFetch(json(listed));

    await expect(fetchDeletedProjects()).resolves.toEqual(listed);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/deleted');
  });

  it('a wrong audit shape is a typed error, never a crash', async () => {
    mockFetch(json({ entries: 'not an array', head_hash: 'x', error: null }));
    const error = await fetchAudit(SAMPLE_PROJECT_ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('shape');
  });
});

// IMP-34: the skills library API serves S40 (templates, copies, GitHub sources, history).
const manifest = (id: string): SkillManifest =>
  ({
    id,
    title: id,
    description: 'A skill.',
    stages: ['planning'],
    source: { kind: 'template' },
    licence: 'Apache-2.0',
    notice: null,
    version: '1',
    reads: ['Pitch'],
    proposes: ['Glossary terms'],
    tools: [],
    scripts: [],
    invocation: `/${id}`,
    body: 'Do the thing.',
  }) as unknown as SkillManifest;

const librarySkill = (id: string, kind = 'template', policy = 'pinned') => ({
  manifest: manifest(id),
  policy,
  kind,
  uses: 0,
});

const listed: SkillsResponse = {
  skills: [
    librarySkill('ears'),
    librarySkill('grill', 'github', 'auto'),
    librarySkill('words', 'user'),
  ],
  sources: [
    {
      id: 'spekin',
      name: 'Spekin templates',
      kind: 'template',
      licence: 'Apache-2.0',
      notice: null,
      commit: null,
      policy: 'Ships with Spekin',
      count: 4,
    },
  ],
} as unknown as SkillsResponse;

describe('Skills library API (IMP-34)', () => {
  it('fetchSkills returns the templates, copies and sources', async () => {
    const spy = mockFetch(json(listed));

    await expect(fetchSkills()).resolves.toEqual(listed);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills');
  });

  it('copySkill posts to the copy URL and returns a user copy', async () => {
    const copied = librarySkill('ears-mine', 'user');
    const req: CopySkillRequest = { new_id: 'ears-mine', new_title: 'EARS mine' };
    const spy = mockFetch(json(copied));

    await expect(copySkill('ears', req)).resolves.toEqual(copied);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/ears/copy');
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(spy.mock.calls[0]?.[1]?.body))).toEqual(req);
  });

  it('editSkill sends a PUT and keeps the new version', async () => {
    const edited = librarySkill('ears-mine', 'user');
    const req: EditSkillRequest = { title: 'EARS Meranti', body: 'Ask in Bahasa first.' };
    const spy = mockFetch(json(edited));

    await expect(editSkill('ears-mine', req)).resolves.toEqual(edited);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/ears-mine');
    expect(spy.mock.calls[0]?.[1]?.method).toBe('PUT');
  });

  it('addGithubSkill posts the source and returns the pinned skill', async () => {
    const pinned = librarySkill('grill', 'github', 'auto');
    const req: AddGithubSkillRequest = {
      repo: 'example/skills',
      path: 'skills/grill',
      git_ref: 'main',
      policy: 'auto',
    };
    const spy = mockFetch(json(pinned));

    await expect(addGithubSkill(req)).resolves.toEqual(pinned);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/github');
    expect(JSON.parse(String(spy.mock.calls[0]?.[1]?.body))).toEqual(req);
  });

  it('checkSkillForUpdates returns an applied update', async () => {
    const outcome = {
      outcome: 'applied',
      skill: librarySkill('grill', 'github', 'auto'),
      version: '2',
      seq: 2,
    };
    const req: SkillCheckRequest = {};
    const spy = mockFetch(json(outcome));

    await expect(checkSkillForUpdates('grill', req)).resolves.toEqual(outcome);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/grill/check');
  });

  it('checkSkillForUpdates keeps a held update with reasons and diff', async () => {
    const outcome = {
      outcome: 'held',
      held: {
        skill_id: 'grill',
        from_version: '1.3.0',
        to_version: '1.7.0',
        reasons: [{ code: 'injection_detected', pattern: 'export secret' }],
        diff: [{ op: 'add', text: 'export secret' }],
        at: 100,
      },
      seq: 2,
    };
    mockFetch(json(outcome));

    await expect(checkSkillForUpdates('grill', {})).resolves.toEqual(outcome);
  });

  it('fetchSkillHistory lists the version history', async () => {
    const history = [
      {
        seq: 1,
        skill_id: 'ears-mine',
        action: 'copied',
        version: '1',
        reason: 'copied from ears',
        at: 100,
        reasons: [],
      },
    ];
    const spy = mockFetch(json(history));

    await expect(fetchSkillHistory('ears-mine')).resolves.toEqual(history);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/ears-mine/history');
  });

  it('rollbackSkill posts to the version URL', async () => {
    const rolled = librarySkill('ears-mine', 'user');
    const spy = mockFetch(json(rolled));

    await expect(rollbackSkill('ears-mine', '1')).resolves.toEqual(rolled);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/ears-mine/rollback/1');
    expect(spy.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('a 409 on edit is a typed http error carrying the code', async () => {
    mockFetch(json({ code: 'not_editable', message: 'templates are immutable' }, 409));

    const error = await editSkill('ears', { title: 'x' }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('http');
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('not_editable');
  });

  it('a wrong skills shape is a typed error, never a crash', async () => {
    mockFetch(json({ skills: 'not an array' }));
    const error = await fetchSkills().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('shape');
  });
});

// IMP-37: GET /api/projects/{id}/contracts serves S37's build contracts.
const check = (name: string): Check => ({ name, kind: 'unit', owner: 'core' });
const contract = (id: string, title: string): Contract =>
  ({ id, title, changed_at: 1 as unknown as bigint, checks: [check(`${title} test`)] }) as unknown as Contract;

const contractsBody: ContractsResponse = {
  contracts: [contract('R-DASH-014', 'Variance table behaviour')],
  evidence: [
    {
      check: 'Variance table behaviour test',
      commit: 'b4a1f9c',
      at: 1 as unknown as bigint,
      result: 'passed',
      duration_ms: 1200 as unknown as bigint,
      log: 'fixture log excerpt',
    },
  ],
  matrix: [
    { contract: 'R-DASH-014', check: 'Variance table behaviour test', status: 'met' },
  ],
} as unknown as ContractsResponse;

describe('Build contracts API (IMP-37)', () => {
  it('fetchContracts returns the contracts, evidence and matrix', async () => {
    const spy = mockFetch(json(contractsBody));

    await expect(fetchContracts(SAMPLE_PROJECT_ID)).resolves.toEqual(contractsBody);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/projects/meranti-yard/contracts');
  });

  it('an unknown project is null, not an empty list (404)', async () => {
    mockFetch(new Response('not found', { status: 404 }));

    await expect(fetchContracts('nope')).resolves.toBeNull();
  });

  it('a wrong contracts shape is a typed error, never a crash', async () => {
    mockFetch(json({ contracts: 'not an array', evidence: [], matrix: [] }));

    const error = await fetchContracts(SAMPLE_PROJECT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('shape');
  });

  it('bad JSON is a typed error, never a crash', async () => {
    mockFetch(new Response('<html>oops</html>', { status: 200 }));

    const error = await fetchContracts(SAMPLE_PROJECT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('json');
  });
});

// IMP-43: GET /api/skills/audit serves the skills library's own hash-chained log. It reuses the
// project audit client's shape check (both routes answer the same generated AuditResponse).
describe('Skills audit API (IMP-43)', () => {
  const entry = {
    seq: 1,
    actor: 'sample-user',
    action: 'skill_update_applied',
    target_id: 'ears',
    revision: null,
    reason: 'wording',
    at: 1_735_689_600,
    prev_hash: '0'.repeat(64),
    hash: 'a'.repeat(64),
  };
  const audit = { entries: [entry], head_hash: entry.hash, error: null } as unknown as AuditResponse;

  it('fetchSkillsAudit returns the mocked body and reads GET /api/skills/audit', async () => {
    const spy = mockFetch(json(audit));

    await expect(fetchSkillsAudit()).resolves.toEqual(audit);
    expect(String(spy.mock.calls[0]?.[0])).toBe('/api/skills/audit');
  });

  it('a 404 answers null, not an empty chain', async () => {
    mockFetch(new Response('not found', { status: 404 }));

    await expect(fetchSkillsAudit()).resolves.toBeNull();
  });

  it('a wrong shape is a typed error, never a crash', async () => {
    mockFetch(json({ entries: 'not an array', head_hash: 'x', error: null }));

    const error = await fetchSkillsAudit().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('shape');
  });

  it('bad JSON is a typed error, never a crash', async () => {
    mockFetch(new Response('<html>oops</html>', { status: 200 }));

    const error = await fetchSkillsAudit().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('json');
  });

  it('a refused connection is a typed network error, never a raw TypeError', async () => {
    mockFetch(() => {
      throw new TypeError('fetch failed');
    });

    const error = await fetchSkillsAudit().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('network');
  });
});

describe('Planning API (OD-A7)', () => {
  const view = {
    stages: STAGES,
    accepted: [{ artifact: 'pitch', n: 2, content: '# Pitch' }],
  };

  it('reads and reports the planning view, and accepts one artifact', async () => {
    const calls: [string, string | undefined, string | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      calls.push([url, init.method, init.body as string | undefined]);
      return json(url.endsWith('/accept') ? { n: 3, content: '# Pitch 3' } : view);
    });
    expect((await fetchPlanning('p 1')).accepted[0]?.n).toBe(2);
    await reportPlanning('p 1', { running: true, drafts: ['pitch'] });
    expect(await acceptArtifact('p 1', 'pitch', { base: 2, content: '# Pitch 3' })).toEqual({ n: 3, content: '# Pitch 3' });
    expect(calls.map(([url, method]) => (method ?? 'GET') + ' ' + url.replace(/^.*\/api\//, ''))).toEqual([
      'GET projects/p%201/planning',
      'POST projects/p%201/planning',
      'POST projects/p%201/revisions/pitch/accept',
    ]);
    expect(JSON.parse(calls[1]![2]!)).toEqual({ running: true, drafts: ['pitch'] });
    expect(JSON.parse(calls[2]![2]!)).toEqual({ base: 2, content: '# Pitch 3' });
  });

  it('refuses an unexpected view, and an unknown project is an error', async () => {
    mockFetch(json({ stages: [], accepted: [{ artifact: 'tickets', n: 1, content: 'x' }] }));
    await expect(fetchPlanning('p-1')).rejects.toMatchObject({ kind: 'shape' });
    mockFetch(json({ code: 'project_not_found', message: 'unknown project' }, 404));
    await expect(fetchPlanning('p-1')).rejects.toBeInstanceOf(ApiError);
  });
});
