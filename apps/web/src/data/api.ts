// The API source: one typed client for the Rust server (crates/spekin-server).
// Types come from @spekin/contracts, which is generated from the Rust types (R-ARC-3).
// This module only fetches and checks shapes. It decides no rules, and the screens still
// read apps/web/src/data/source.ts until the lead switches them (IMP-03 note).
import type {
  AcceptBreakdownRequest,
  BreakdownView,
  BundleView,
  ExportRequest,
  HandoffRequest,
  SealExportRequest,
  SealHandoffRequest,
  AddGithubSkillRequest,
  AuditEntry,
  AuditError,
  AuditResponse,
  BuildContextRequest,
  BuildManifestRequest,
  Check,
  CheckProjectRequest,
  GitStatus,
  LinkCreateRequest,
  LinkDetail,
  LinkedEntry,
  LinkSummary,
  FileContentView,
  GitAction,
  OrganiseApplyRequest,
  OrganiseDiff,
  OrganiseJob,
  OrganiseScan,
  LinkUpdateRequest,
  LinkedHosting,
  OutgoingResponse,
  ReleasesResponse,
  SiteStatusView,
  UnlinkResponse,
  NameSuggestion,
  FolderPick,
  FolderPicker,
  CheckSkillUpdateRequest,
  Contract,
  ContractsResponse,
  CopySkillRequest,
  DeletedProjectView,
  EditSkillRequest,
  EstimateRunRequest,
  Evidence,
  GenUiValidation,
  HeldUpdate,
  InitProjectRequest,
  AcceptPrdRequest,
  AnswerInterviewRequest,
  GeneratePrdRequest,
  InterviewState,
  StartInterviewRequest,
  LibrarySkill,
  LinkProjectFolderRequest,
  LiveProjectView,
  RunChecksRequest,
  Manifest,
  MatrixRow,
  ModelCapability,
  Project,
  ProjectDraft,
  ProjectEntry,
  Rejection,
  RequestContext,
  Reservation,
  ReserveRunRequest,
  Revision,
  RunEstimate,
  Settlement,
  SettleRunRequest,
  SkillCheckRequest,
  SkillHistoryEntry,
  SkillManifest,
  SkillUpdateOutcome,
  SkillsResponse,
  Stage,
  UpdateCheck,
  UsageSnapshot,
  AcceptArtifactRequest,
  AcceptFrameRequest,
  FramesView,
  RejectFrameRequest,
  RevertFrameRequest,
  PlanningArtifact,
  PlanningReport,
  PlanningView,
  AcceptDesignRequest,
  ChooseTokenRequest,
  AddReferenceRequest,
  DesignRequest,
  DesignView,
  ListedReference,
  RemoveReferenceRequest,
  ReferencesView,
  ResolveContradictionRequest,
  ScanSessionsRequest,
  ScanSessionsResult,
  AutodeployActionResult,
  AutodeployLogsView,
  AutodeployRunRequest,
  AutodeployStatusView,
  VisionSyncState,
} from '@spekin/contracts';
// ts-rs exports the contract types, not the enum values; the value lists come from Rust (IMP-44).
import { STAGE_IDS, STAGE_TONES } from '@spekin/contracts';

/** What went wrong, so callers can branch without matching on messages. */
export type ApiErrorKind =
  /** The server could not be reached at all (offline, refused, DNS). */
  | 'network'
  /** The server answered, but not with 2xx or 404. */
  | 'http'
  /** The body was not JSON. */
  | 'json'
  /** The body was JSON, but not the contract shape. */
  | 'shape';

/** A typed failure from the API client. Bad input never escapes as a raw SyntaxError or TypeError. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly url: string;

  constructor(
    kind: ApiErrorKind,
    message: string,
    details: { url: string; status?: number; code?: string; cause?: unknown },
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.url = details.url;
    this.status = details.status;
    this.code = details.code;
    if (details.cause !== undefined) this.cause = details.cause;
  }
}

export interface ApiOptions {
  /** Server origin, for example "http://127.0.0.1:8787". Defaults to VITE_API_BASE, then same origin. */
  baseUrl?: string;
  /** Lets a screen cancel a request when the stage switches away. */
  signal?: AbortSignal;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
const oneOf = <T extends string>(allowed: readonly T[], v: unknown): v is T =>
  isString(v) && (allowed as readonly string[]).includes(v);

/** True when the value is a contract Project (S35 top bar). */
export function isProject(v: unknown): v is Project {
  return (
    isRecord(v) &&
    isString(v.name) &&
    isString(v.product) &&
    isString(v.increment) &&
    isString(v.spec) &&
    isString(v.user) &&
    isString(v.initials)
  );
}

/** True when the value is a contract Stage (S35 stage bar). */
export function isStage(v: unknown): v is Stage {
  return (
    isRecord(v) &&
    oneOf(STAGE_IDS, v.id) &&
    isString(v.n) &&
    isString(v.name) &&
    oneOf(STAGE_TONES, v.st) &&
    isString(v.text)
  );
}

/** True when the value is the eight stages. */
export function isStages(v: unknown): v is Stage[] {
  return Array.isArray(v) && v.every(isStage);
}

function isRevision(v: unknown): v is Revision {
  return isRecord(v) && isNumber(v.n) && isString(v.content);
}

function isRejection(v: unknown): v is Rejection {
  return isRecord(v) && isString(v.id) && isNumber(v.base) && isString(v.reason);
}

// Runtime mirrors of the IMP-30/31 Rust enums. ts-rs exports types, not values.
const AUDIT_ACTIONS = [
  'accept',
  'reject',
  'revert',
  'delete',
  'restore',
  'reserve',
  'settle',
  'skill_update_applied',
  'skill_update_held',
  'export',
] as const;
const AUDIT_ERROR_KINDS = ['edited', 'broken_chain', 'sequence', 'truncated'] as const;

function isAuditEntry(v: unknown): v is AuditEntry {
  return (
    isRecord(v) &&
    isNumber(v.seq) &&
    isString(v.actor) &&
    oneOf(AUDIT_ACTIONS, v.action) &&
    isString(v.target_id) &&
    (v.revision === null || isString(v.revision)) &&
    isString(v.reason) &&
    isNumber(v.at) &&
    isString(v.prev_hash) &&
    isString(v.hash)
  );
}

function isAuditError(v: unknown): v is AuditError {
  return (
    isRecord(v) &&
    AUDIT_ERROR_KINDS.some(
      (kind) => isRecord(v[kind]) && isNumber((v[kind] as Record<string, unknown>).seq),
    )
  );
}

function isAuditResponse(v: unknown): v is AuditResponse {
  return (
    isRecord(v) &&
    Array.isArray(v.entries) &&
    v.entries.every(isAuditEntry) &&
    isString(v.head_hash) &&
    (v.error === null || isAuditError(v.error))
  );
}

function isProjectEntry(v: unknown): v is ProjectEntry {
  return (
    isRecord(v) &&
    isString(v.id) &&
    isProject(v.project) &&
    Array.isArray(v.revisions) &&
    v.revisions.every(isString) &&
    isNumber(v.changed_at) &&
    (v.deleted_at === null || isNumber(v.deleted_at))
  );
}

function isDeletedProjectView(v: unknown): v is DeletedProjectView {
  return isRecord(v) && isProjectEntry(v.entry) && isNumber(v.days_left);
}

const CHECK_KINDS = ['unit', 'property', 'e2e', 'harness'] as const;
const OWNER_LANES = ['ui', 'core', 'lead'] as const;
const CONTRACT_STATUSES = ['met', 'failing', 'not_run', 'stale'] as const;
const EVIDENCE_RESULTS = ['passed', 'failed', 'skipped'] as const;

function isCheck(v: unknown): v is Check {
  return (
    isRecord(v) &&
    isString(v.name) &&
    oneOf(CHECK_KINDS, v.kind) &&
    oneOf(OWNER_LANES, v.owner)
  );
}

function isContract(v: unknown): v is Contract {
  return (
    isRecord(v) &&
    isString(v.id) &&
    isString(v.title) &&
    isNumber(v.changed_at) &&
    Array.isArray(v.checks) &&
    v.checks.every(isCheck)
  );
}

function isEvidence(v: unknown): v is Evidence {
  return (
    isRecord(v) &&
    isString(v.check) &&
    isString(v.commit) &&
    isNumber(v.at) &&
    oneOf(EVIDENCE_RESULTS, v.result) &&
    isNumber(v.duration_ms) &&
    isString(v.log)
  );
}

function isMatrixRow(v: unknown): v is MatrixRow {
  return (
    isRecord(v) &&
    isString(v.contract) &&
    isString(v.check) &&
    oneOf(CONTRACT_STATUSES, v.status)
  );
}

function isContractsResponse(v: unknown): v is ContractsResponse {
  return (
    isRecord(v) &&
    Array.isArray(v.contracts) &&
    v.contracts.every(isContract) &&
    Array.isArray(v.evidence) &&
    v.evidence.every(isEvidence) &&
    Array.isArray(v.matrix) &&
    v.matrix.every(isMatrixRow)
  );
}

function isSettlement(v: unknown): v is Settlement {
  return (
    isRecord(v) &&
    isString(v.run_id) &&
    isString(v.idempotency_key) &&
    isNumber(v.reserved) &&
    isNumber(v.charged) &&
    isNumber(v.refunded) &&
    isBoolean(v.cancelled)
  );
}

function isRunEstimate(v: unknown): v is RunEstimate {
  return isRecord(v) && isNumber(v.min) && isNumber(v.max) && isNumber(v.reserve);
}

function isReservation(v: unknown): v is Reservation {
  return (
    isRecord(v) &&
    isString(v.run_id) &&
    isString(v.person_id) &&
    isString(v.idempotency_key) &&
    isNumber(v.reserved) &&
    isNumber(v.charged) &&
    isNumber(v.refunded) &&
    oneOf(['active', 'settled', 'cancelled'] as const, v.status)
  );
}

function isUsageSnapshot(v: unknown): v is UsageSnapshot {
  return (
    isRecord(v) &&
    isNumber(v.used) &&
    isNumber(v.reserved) &&
    isNumber(v.pending) &&
    isNumber(v.committed) &&
    isNumber(v.cap) &&
    isNumber(v.left) &&
    oneOf(['calm', 'warn', 'crit'] as const, v.severity)
  );
}

function isModelCapability(v: unknown): v is ModelCapability {
  return (
    isRecord(v) &&
    isString(v.id) &&
    isString(v.name) &&
    isString(v.provider) &&
    isNumber(v.context_tokens) &&
    isNumber(v.max_output_tokens) &&
    isBoolean(v.image_input) &&
    isBoolean(v.tools) &&
    oneOf(['selected', 'available', 'unavailable'] as const, v.availability)
  );
}

function isGenUiValidation(v: unknown): v is GenUiValidation {
  if (!isRecord(v)) return false;
  if (v.status === 'ok') return isRecord(v.card);
  if (v.status === 'rejected') return isRecord(v.reason) && isString(v.reason.code);
  return false;
}

function isUpdateCheck(v: unknown): v is UpdateCheck {
  return (
    isRecord(v) &&
    isString(v.skill_id) &&
    isString(v.from_version) &&
    isString(v.to_version) &&
    oneOf(['auto', 'notify', 'pinned'] as const, v.policy) &&
    isRecord(v.decision) &&
    oneOf(['apply', 'hold'] as const, v.decision.decision)
  );
}

const SKILL_SOURCE_KINDS = ['template', 'github', 'user'] as const;
const SKILL_HISTORY_ACTIONS = [
  'copied',
  'edited',
  'installed',
  'update_applied',
  'update_held',
  'rolled_back',
] as const;
const DIFF_OPS = ['context', 'remove', 'add'] as const;
const HOLD_REASON_CODES = [
  'licence_changed',
  'tool_added',
  'script_added',
  'injection_detected',
  'policy_notify',
  'policy_pinned',
] as const;

function isSkillManifest(v: unknown): v is SkillManifest {
  return (
    isRecord(v) &&
    isString(v.id) &&
    isString(v.title) &&
    isString(v.description) &&
    Array.isArray(v.stages) &&
    isRecord(v.source) &&
    oneOf(SKILL_SOURCE_KINDS, v.source.kind) &&
    isString(v.licence) &&
    (v.notice === null || isString(v.notice)) &&
    isString(v.version) &&
    Array.isArray(v.reads) &&
    Array.isArray(v.proposes) &&
    Array.isArray(v.tools) &&
    Array.isArray(v.scripts) &&
    isString(v.invocation) &&
    isString(v.body)
  );
}

function isLibrarySkill(v: unknown): v is LibrarySkill {
  return (
    isRecord(v) &&
    isSkillManifest(v.manifest) &&
    oneOf(['auto', 'notify', 'pinned'] as const, v.policy) &&
    oneOf(SKILL_SOURCE_KINDS, v.kind) &&
    isNumber(v.uses)
  );
}

function isSkillsResponse(v: unknown): v is SkillsResponse {
  return (
    isRecord(v) &&
    Array.isArray(v.skills) &&
    v.skills.every(isLibrarySkill) &&
    Array.isArray(v.sources) &&
    v.sources.every(
      (s) =>
        isRecord(s) &&
        isString(s.id) &&
        isString(s.name) &&
        isString(s.kind) &&
        isString(s.licence) &&
        isString(s.policy) &&
        isNumber(s.count),
    )
  );
}

function isHeldUpdate(v: unknown): v is HeldUpdate {
  return (
    isRecord(v) &&
    isString(v.skill_id) &&
    isString(v.from_version) &&
    isString(v.to_version) &&
    Array.isArray(v.reasons) &&
    v.reasons.every((r) => isRecord(r) && oneOf(HOLD_REASON_CODES, r.code)) &&
    Array.isArray(v.diff) &&
    v.diff.every((d) => isRecord(d) && oneOf(DIFF_OPS, d.op) && isString(d.text)) &&
    isNumber(v.at)
  );
}

function isSkillUpdateOutcome(v: unknown): v is SkillUpdateOutcome {
  if (!isRecord(v)) return false;
  if (v.outcome === 'applied') {
    return isLibrarySkill(v.skill) && isString(v.version) && isNumber(v.seq);
  }
  if (v.outcome === 'held') return isHeldUpdate(v.held) && isNumber(v.seq);
  return false;
}

function isSkillHistoryEntry(v: unknown): v is SkillHistoryEntry {
  return (
    isRecord(v) &&
    isNumber(v.seq) &&
    isString(v.skill_id) &&
    oneOf(SKILL_HISTORY_ACTIONS, v.action) &&
    isString(v.version) &&
    isString(v.reason) &&
    isNumber(v.at) &&
    Array.isArray(v.reasons)
  );
}

function isRequestContext(v: unknown): v is RequestContext {
  return isRecord(v) && Array.isArray(v.items) && isNumber(v.total_estimated_tokens);
}

function isManifest(v: unknown): v is Manifest {
  return (
    isRecord(v) &&
    isString(v.manifest_id) &&
    isString(v.spec_rev) &&
    isString(v.framework) &&
    Array.isArray(v.artifacts) &&
    Array.isArray(v.exclusions) &&
    Array.isArray(v.required_inputs) &&
    (v.assets === undefined || Array.isArray(v.assets)) &&
    (v.unbundled === undefined || Array.isArray(v.unbundled))
  );
}

const envBase = (import.meta.env?.VITE_API_BASE as string | undefined) ?? '';

function apiBase(options: ApiOptions): string {
  return (options.baseUrl ?? envBase).replace(/\/+$/, '');
}

/** The URL the server serves one project under. */
export function projectUrl(id: string, options: ApiOptions = {}): string {
  return `${apiBase(options)}/api/projects/${encodeURIComponent(id)}`;
}

/** The URL the server serves that project's stages under. */
export function stagesUrl(id: string, options: ApiOptions = {}): string {
  return `${projectUrl(id, options)}/stages`;
}

/** The URL the server serves that project's build contracts under. */
export function contractsUrl(id: string, options: ApiOptions = {}): string {
  return `${projectUrl(id, options)}/contracts`;
}

type JsonResult = { found: false } | { found: true; value: unknown };

async function readErrorDetails(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const parsed: unknown = await response.json();
    if (isRecord(parsed) && isString(parsed.code) && isString(parsed.message)) {
      return { code: parsed.code, message: parsed.message };
    }
  } catch {
    // Non-JSON error body; fall back to status-only message.
  }
  return {};
}

async function doFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (cause) {
    // A caller that cancels on purpose gets its own AbortError back, not an API failure.
    if (cause instanceof Error && cause.name === 'AbortError') throw cause;
    throw new ApiError('network', `cannot reach the API at ${url}`, { url, cause });
  }
}

async function parseJson(response: Response, url: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (cause) {
    throw new ApiError('json', `API body is not JSON: ${url}`, { url, cause });
  }
}

async function getJson(url: string, signal: AbortSignal | undefined): Promise<JsonResult> {
  const response = await doFetch(url, { headers: { accept: 'application/json' }, signal });
  // The server answers 404 for an id it does not serve; that is "no such project", not a failure.
  if (response.status === 404) return { found: false };
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  return { found: true, value: await parseJson(response, url) };
}

async function postJson(
  url: string,
  body: unknown | undefined,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  // Always declared, body or not: a browser sends `Content-Length: 0` with a bodiless POST, and the
  // server refuses a POST that has a body header and no JSON content type.
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
  const init: RequestInit = { method: 'POST', headers, signal };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await doFetch(url, init);
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  return parseJson(response, url);
}

async function putJson(
  url: string,
  body: unknown | undefined,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const init: RequestInit = { method: 'PUT', headers, signal };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await doFetch(url, init);
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  return parseJson(response, url);
}

/**
 * The project context for one id, as the server serves it.
 * `null` means the server does not know the id (404), which is different from an empty project.
 */
export async function fetchProject(id: string, options: ApiOptions = {}): Promise<Project | null> {
  const url = projectUrl(id, options);
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isProject(result.value)) {
    throw new ApiError('shape', `API project body is not a Project: ${url}`, { url });
  }
  return result.value;
}

/**
 * The eight stages for one id, in header order, as the server serves them.
 * `null` means the server does not know the id (404).
 */
export async function fetchStages(id: string, options: ApiOptions = {}): Promise<Stage[] | null> {
  const url = stagesUrl(id, options);
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isStages(result.value)) {
    throw new ApiError('shape', `API stages body is not a Stage[]: ${url}`, { url });
  }
  return result.value;
}

// OD-A2: real projects (live mode). The rules live in spekin-core; these only fetch and check shapes.

function isLiveProjectView(v: unknown): v is LiveProjectView {
  if (!isRecord(v) || typeof v.deleted !== 'boolean' || !isNumber(v.days_left)) return false;
  const r = v.record;
  return isRecord(r) && isString(r.id) && isProject(r.project) && isStages(r.stages) && (r.domain === null || isString(r.domain)) && isString(r.idea);
}

/** Every real project the server keeps, deleted ones marked. */
export async function fetchLiveProjects(options: ApiOptions = {}): Promise<LiveProjectView[]> {
  const url = `${apiBase(options)}/api/projects`;
  const result = await getJson(url, options.signal);
  if (!result.found || !Array.isArray(result.value) || !result.value.every(isLiveProjectView)) {
    throw new ApiError('shape', `API projects body is not a LiveProjectView[]: ${url}`, { url });
  }
  return result.value;
}

// Link-in-place (owner rule, 11 Dec 2026): folders that already exist on this computer.
const isLinkedEntry = (v: unknown): v is LinkedEntry =>
  isRecord(v) && typeof v.present === 'boolean' && isRecord(v.link) && isString(v.link.id) && isString(v.link.name) && isString(v.link.path) && Array.isArray(v.link.stages) && Array.isArray(v.link.tasks) && isRecord(v.link.hosting);
const isGitStatus = (v: unknown): v is GitStatus => isRecord(v) && typeof v.is_repo === 'boolean' && isString(v.branch) && Array.isArray(v.files);

/** Every linked folder, each with whether it is still there. */
export async function fetchLinks(options: ApiOptions = {}): Promise<LinkedEntry[]> {
  const url = `${apiBase(options)}/api/links`;
  const result = await getJson(url, options.signal);
  if (!result.found || !isRecord(result.value) || !Array.isArray(result.value.links) || !result.value.links.every(isLinkedEntry)) {
    throw new ApiError('shape', `API links body is not a LinksResponse: ${url}`, { url });
  }
  return result.value.links;
}

/** Link the folder at this path, in place. */
export async function createLink(req: LinkCreateRequest, options: ApiOptions = {}): Promise<LinkDetail> {
  const url = `${apiBase(options)}/api/links`;
  const value = await postJson(url, req, options.signal);
  if (!isRecord(value) || !isLinkedEntry(value.entry) || !(value.git === null || value.git === undefined || isGitStatus(value.git))) {
    throw new ApiError('shape', `API link body is not a LinkDetail: ${url}`, { url });
  }
  return value as LinkDetail;
}

/** The linked folder's own git: branch and uncommitted files, or not a repository. */
export async function fetchLinkGit(id: string, options: ApiOptions = {}): Promise<GitStatus | null> {
  const url = `${apiBase(options)}/api/links/${encodeURIComponent(id)}/git`;
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isGitStatus(result.value)) throw new ApiError('shape', `API git body is not a GitStatus: ${url}`, { url });
  return result.value;
}

/** The linked project's status summary: its stage, site, latest release, last push, uncommitted. */
export async function fetchLinkSummary(id: string, options: ApiOptions = {}): Promise<LinkSummary | null> {
  const url = `${apiBase(options)}/api/links/${encodeURIComponent(id)}/summary`;
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  const v = result.value;
  if (!isRecord(v) || typeof v.present !== 'boolean' || !isString(v.current_stage) || !isRecord(v.site)) {
    throw new ApiError('shape', `API summary body is not a LinkSummary: ${url}`, { url });
  }
  return v as LinkSummary;
}

/** Any method with a JSON body (or none), the same error handling as postJson. */
async function sendJson(method: 'PATCH' | 'DELETE' | 'PUT' | 'POST', url: string, body: unknown, signal: AbortSignal | undefined): Promise<unknown> {
  if (method === 'POST') return postJson(url, body, signal);
  if (method === 'PUT') return putJson(url, body, signal);
  const headers: Record<string, string> = { accept: 'application/json' };
  const init: RequestInit = { method, headers, signal };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await doFetch(url, init);
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  return parseJson(response, url);
}
const linkUrl = (options: ApiOptions, id: string, rest = '') => `${apiBase(options)}/api/links/${encodeURIComponent(id)}${rest}`;
const shape = (url: string, what: string) => new ApiError('shape', `API body is not a ${what}: ${url}`, { url });

/** One linked folder with its git (S59): null when no link has this id. */
export async function fetchLink(id: string, options: ApiOptions = {}): Promise<LinkDetail | null> {
  const url = linkUrl(options, id);
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  const v = result.value;
  if (!isRecord(v) || !isLinkedEntry(v.entry) || !(v.git === null || v.git === undefined || isGitStatus(v.git))) throw shape(url, 'LinkDetail');
  return v as LinkDetail;
}

/** One file of the linked folder, read-only (S59 file view). */
export async function fetchLinkContent(id: string, path: string, options: ApiOptions = {}): Promise<FileContentView> {
  const url = linkUrl(options, id, '/content?path=' + encodeURIComponent(path));
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !isString(v.content) || typeof v.truncated !== 'boolean' || typeof v.binary !== 'boolean') throw shape(url, 'FileContentView');
  return v as FileContentView;
}

/** Version tags, newest first. */
export async function fetchLinkReleases(id: string, options: ApiOptions = {}): Promise<ReleasesResponse> {
  const url = linkUrl(options, id, '/releases');
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !Array.isArray(v.releases)) throw shape(url, 'ReleasesResponse');
  return v as ReleasesResponse;
}

/** The commits Push would send. */
export async function fetchLinkOutgoing(id: string, options: ApiOptions = {}): Promise<OutgoingResponse> {
  const url = linkUrl(options, id, '/git/outgoing');
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !Array.isArray(v.commits)) throw shape(url, 'OutgoingResponse');
  return v as OutgoingResponse;
}

/** Check the live site once (10 s). */
export async function checkLinkLive(id: string, options: ApiOptions = {}): Promise<LinkedHosting> {
  const url = linkUrl(options, id, '/live/check');
  const v = await postJson(url, undefined, options.signal);
  if (!isRecord(v) || !isString(v.status)) throw shape(url, 'LinkedHosting');
  return v as LinkedHosting;
}

/** Set the site status by hand, or clear it (status null). */
export async function setLinkOverride(id: string, status: string | null, options: ApiOptions = {}): Promise<SiteStatusView> {
  const url = linkUrl(options, id, '/live/override');
  const v = status === null ? await sendJson('DELETE', url, undefined, options.signal) : await sendJson('PUT', url, { status }, options.signal);
  if (!isRecord(v) || !isString(v.status)) throw shape(url, 'SiteStatusView');
  return v as SiteStatusView;
}

/** git add -A, then git commit -m. */
export async function commitLink(id: string, message: string, options: ApiOptions = {}): Promise<GitAction> {
  const url = linkUrl(options, id, '/git/commit');
  const v = await postJson(url, { message }, options.signal);
  if (!isRecord(v) || typeof v.ok !== 'boolean') throw shape(url, 'GitAction');
  return v as GitAction;
}

/** Push the current branch to its own upstream; the server checks branch and count again. */
export async function pushLink(id: string, branch: string, ahead: number, options: ApiOptions = {}): Promise<GitAction> {
  const url = linkUrl(options, id, '/git/push');
  const v = await postJson(url, { branch, ahead }, options.signal);
  if (!isRecord(v) || typeof v.ok !== 'boolean') throw shape(url, 'GitAction');
  return v as GitAction;
}

/** S64 organiser: read-only audit and move plan; nothing on disk changes. */
export async function scanOrganise(id: string, options: ApiOptions = {}): Promise<OrganiseScan> {
  const url = linkUrl(options, id, '/organise/scan');
  const v = await postJson(url, undefined, options.signal);
  if (!isRecord(v) || typeof v.score !== 'number' || !Array.isArray(v.moves)) throw shape(url, 'OrganiseScan');
  return v as OrganiseScan;
}

/** S64 organiser: apply the approved subset of the plan (clean tree, base commit checked again). */
export async function applyOrganise(id: string, request: OrganiseApplyRequest, options: ApiOptions = {}): Promise<OrganiseJob> {
  const url = linkUrl(options, id, '/organise/apply');
  const v = await postJson(url, request, options.signal);
  if (!isRecord(v) || !isString(v.state) || !Array.isArray(v.steps)) throw shape(url, 'OrganiseJob');
  return v as OrganiseJob;
}

/** S64 organiser: the latest apply run, or null when there is none. */
export async function fetchOrganiseJob(id: string, options: ApiOptions = {}): Promise<OrganiseJob | null> {
  const url = linkUrl(options, id, '/organise/apply');
  const result = await getJson(url, options.signal);
  if (!result.found || result.value === null) return null;
  const v = result.value;
  if (!isRecord(v) || !isString(v.state) || !Array.isArray(v.steps)) throw shape(url, 'OrganiseJob');
  return v as OrganiseJob;
}

/** S64 organiser: stop the run; the server rolls back to the base commit. */
export async function cancelOrganise(id: string, options: ApiOptions = {}): Promise<OrganiseJob> {
  const url = linkUrl(options, id, '/organise/cancel');
  const v = await postJson(url, undefined, options.signal);
  if (!isRecord(v) || !isString(v.state)) throw shape(url, 'OrganiseJob');
  return v as OrganiseJob;
}

/** S64 organiser: git show of the organiser commit. */
export async function fetchOrganiseDiff(id: string, commit: string, options: ApiOptions = {}): Promise<OrganiseDiff> {
  const url = linkUrl(options, id, '/organise/diff?commit=' + encodeURIComponent(commit));
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !isString(v.text)) throw shape(url, 'OrganiseDiff');
  return v as OrganiseDiff;
}

/** S64 organiser: git revert of the organiser commit (clean tree, newest commit only). */
export async function revertOrganise(id: string, commit: string, options: ApiOptions = {}): Promise<GitAction> {
  const url = linkUrl(options, id, '/organise/revert');
  const v = await postJson(url, { commit }, options.signal);
  if (!isRecord(v) || typeof v.ok !== 'boolean') throw shape(url, 'GitAction');
  return v as GitAction;
}

/** Point the link at the folder where the project is now. */
export async function relinkLink(id: string, path: string, options: ApiOptions = {}): Promise<LinkDetail> {
  const url = linkUrl(options, id, '/relink');
  const v = await postJson(url, { path }, options.signal);
  if (!isRecord(v) || !isLinkedEntry(v.entry)) throw shape(url, 'LinkDetail');
  return v as LinkDetail;
}

/** Change the words kept with the link (name, description, stage summaries). */
export async function updateLink(id: string, req: LinkUpdateRequest, options: ApiOptions = {}): Promise<LinkDetail> {
  const url = linkUrl(options, id);
  const v = await sendJson('PATCH', url, req, options.signal);
  if (!isRecord(v) || !isLinkedEntry(v.entry)) throw shape(url, 'LinkDetail');
  return v as LinkDetail;
}

/** Remove the link record; the folder is not touched. */
export async function unlinkLink(id: string, options: ApiOptions = {}): Promise<UnlinkResponse> {
  const url = linkUrl(options, id);
  const v = await sendJson('DELETE', url, undefined, options.signal);
  if (!isRecord(v) || typeof v.removed !== 'boolean') throw shape(url, 'UnlinkResponse');
  return v as UnlinkResponse;
}

/** The names the Link a folder dialog offers for a folder, best first. */
export async function suggestFolderName(path: string, options: ApiOptions = {}): Promise<NameSuggestion> {
  const url = `${apiBase(options)}/api/folders/suggest-name?path=${encodeURIComponent(path)}`;
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !Array.isArray(v.candidates) || !v.candidates.every((c) => isRecord(c) && isString(c.name) && isString(c.source))) {
    throw new ApiError('shape', `API suggest-name body is not a NameSuggestion: ${url}`, { url });
  }
  return v as NameSuggestion;
}

/** Whether the computer that runs Spekin can open its own folder dialog. */
export async function fetchFolderPicker(options: ApiOptions = {}): Promise<FolderPicker> {
  const url = `${apiBase(options)}/api/folders/pick`;
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || typeof v.available !== 'boolean' || !isString(v.reason)) {
    throw new ApiError('shape', `API picker body is not a FolderPicker: ${url}`, { url });
  }
  return v as FolderPicker;
}

/** Open the folder dialog on the computer that runs Spekin; resolves when a folder is chosen or the dialog closes. */
export async function pickFolder(options: ApiOptions = {}): Promise<FolderPick> {
  const url = `${apiBase(options)}/api/folders/pick`;
  const v = await postJson(url, undefined, options.signal);
  if (!isRecord(v) || !isString(v.path) || typeof v.cancelled !== 'boolean') {
    throw new ApiError('shape', `API pick body is not a FolderPick: ${url}`, { url });
  }
  return v as FolderPick;
}

/** Check the create dialog's input and name the project, before the engine creates it. */
export async function checkProject(req: CheckProjectRequest, options: ApiOptions = {}): Promise<ProjectDraft> {
  const url = `${apiBase(options)}/api/projects/check`;
  const value = await postJson(url, req, options.signal);
  if (!isRecord(value) || !isString(value.name) || !isString(value.idea)) {
    throw new ApiError('shape', `API check body is not a ProjectDraft: ${url}`, { url });
  }
  return { name: value.name, idea: value.idea };
}

/** Keep an engine project's stages, state and ledger (idempotent). */
export async function initProject(id: string, req: InitProjectRequest, options: ApiOptions = {}): Promise<LiveProjectView> {
  const url = `${projectUrl(id, options)}/init`;
  const value = await postJson(url, req, options.signal);
  if (!isLiveProjectView(value)) {
    throw new ApiError('shape', `API init body is not a LiveProjectView: ${url}`, { url });
  }
  return value;
}

const PLANNING_ARTIFACTS: readonly string[] = ['interview', 'decisions', 'pitch', 'spec'] satisfies PlanningArtifact[];

function isPlanningView(v: unknown): v is PlanningView {
  return (
    isRecord(v) &&
    isStages(v.stages) &&
    Array.isArray(v.accepted) &&
    v.accepted.every((a: unknown) => isRecord(a) && PLANNING_ARTIFACTS.includes(a.artifact as string) && typeof a.n === 'number' && isString(a.content))
  );
}

function planningView(value: unknown, url: string): PlanningView {
  if (!isPlanningView(value)) throw new ApiError('shape', `API planning body is not a PlanningView: ${url}`, { url });
  return value;
}

/** A real project's stages and accepted planning revisions (OD-A7). */
export async function fetchPlanning(projectId: string, options: ApiOptions = {}): Promise<PlanningView> {
  const url = `${projectUrl(projectId, options)}/planning`;
  const result = await getJson(url, options.signal);
  if (!result.found) throw new ApiError('http', `API has no planning for this project: ${url}`, { url, status: 404 });
  return planningView(result.value, url);
}

/** Tell the server what the engine holds; it keeps the stages that follow. Accepts nothing. */
export async function reportPlanning(projectId: string, report: PlanningReport, options: ApiOptions = {}): Promise<PlanningView> {
  const url = `${projectUrl(projectId, options)}/planning`;
  return planningView(await postJson(url, report, options.signal), url);
}

/** A person's Accept of one planning draft: its next revision. */
export async function acceptArtifact(
  projectId: string,
  artifact: PlanningArtifact,
  req: AcceptArtifactRequest,
  options: ApiOptions = {},
): Promise<Revision> {
  const url = `${projectUrl(projectId, options)}/revisions/${encodeURIComponent(artifact)}/accept`;
  const value = await postJson(url, req, options.signal);
  if (!isRevision(value)) {
    throw new ApiError('shape', `API accept body is not a Revision: ${url}`, { url });
  }
  return value;
}

// ── Reference images and the design system (OD-A5) ──

const TOKEN_STATES: readonly string[] = ['inferred', 'accepted', 'conflict'];
const DRAFT_CHOICES: readonly unknown[] = [null, 'accept', 'dismiss'];

function isReference(v: unknown): v is ListedReference {
  return isRecord(v) && isString(v.path) && isString(v.name) && isString(v.mime) && isNumber(v.bytes) && isString(v.batch) && isString(v.sha256) && isNumber(v.added_at) && isNumber(v.days_left);
}

function isReferencesView(v: unknown): v is ReferencesView {
  return isRecord(v) && Array.isArray(v.references) && v.references.every(isReference) && isNumber(v.max_bytes) && isNumber(v.max_per_batch) && isNumber(v.keep_days);
}

function isDesignToken(t: unknown): boolean {
  return isRecord(t) && isString(t.name) && isString(t.value) && isString(t.usage) && isString(t.source);
}

function isDesignView(v: unknown): v is DesignView {
  if (!isRecord(v) || !Array.isArray(v.tokens) || !(v.proposed === null || isString(v.proposed))) return false;
  const accepted = v.accepted;
  if (accepted !== null && !(isRecord(accepted) && isNumber(accepted.n) && isString(accepted.content) && Array.isArray(accepted.tokens) && accepted.tokens.every(isDesignToken))) return false;
  return v.tokens.every(
    (t: unknown) =>
      isRecord(t) && TOKEN_STATES.includes(t.state as string) && DRAFT_CHOICES.includes(t.choice) && (t.accepted_value === null || isString(t.accepted_value)) && isDesignToken(t.token),
  );
}

function shaped<T>(value: unknown, is: (v: unknown) => v is T, what: string, url: string): T {
  if (!is(value)) throw new ApiError('shape', `API body is not ${what}: ${url}`, { url });
  return value;
}

async function readShaped<T>(url: string, is: (v: unknown) => v is T, what: string, signal: AbortSignal | undefined): Promise<T> {
  const result = await getJson(url, signal);
  if (!result.found) throw new ApiError('http', `API has no ${what} for this project: ${url}`, { url, status: 404 });
  return shaped(result.value, is, what, url);
}

/** The reference images of a real project, with the limits. */
export function fetchReferences(projectId: string, options: ApiOptions = {}): Promise<ReferencesView> {
  return readShaped(`${projectUrl(projectId, options)}/references`, isReferencesView, 'a ReferencesView', options.signal);
}

/** Hand one image to the server, which checks it and gives it to the engine. */
export async function addReference(projectId: string, req: AddReferenceRequest, options: ApiOptions = {}): Promise<ListedReference> {
  const url = `${projectUrl(projectId, options)}/references`;
  return shaped(await postJson(url, req, options.signal), isReference, 'a ListedReference', url);
}

/** Remove one reference: its file in the project folder and its record. Answers what is left. */
export async function removeReference(projectId: string, req: RemoveReferenceRequest, options: ApiOptions = {}): Promise<ReferencesView> {
  const url = `${projectUrl(projectId, options)}/references/remove`;
  return shaped(await postJson(url, req, options.signal), isReferencesView, 'a ReferencesView', url);
}

/** The accepted design system of a real project. */
export function fetchDesignSystem(projectId: string, options: ApiOptions = {}): Promise<DesignView> {
  return readShaped(`${projectUrl(projectId, options)}/design-system`, isDesignView, 'a DesignView', options.signal);
}

/** The tokens of the draft, each with its state. Accepts nothing. */
export async function reviewDesignSystem(projectId: string, req: DesignRequest, options: ApiOptions = {}): Promise<DesignView> {
  const url = `${projectUrl(projectId, options)}/design-system`;
  return shaped(await postJson(url, req, options.signal), isDesignView, 'a DesignView', url);
}

/** A person accepts or dismisses one token. It stays in the draft: no revision. */
export async function chooseDesignToken(projectId: string, req: ChooseTokenRequest, options: ApiOptions = {}): Promise<DesignView> {
  const url = `${projectUrl(projectId, options)}/design-system/draft`;
  return shaped(await postJson(url, req, options.signal), isDesignView, 'a DesignView', url);
}

/** A person's Accept of the whole draft DESIGN.md: the next revision. */
export async function acceptDesignSystem(projectId: string, req: AcceptDesignRequest, options: ApiOptions = {}): Promise<Revision> {
  const url = `${projectUrl(projectId, options)}/design-system/accept`;
  return shaped(await postJson(url, req, options.signal), isRevision, 'a Revision', url);
}

function isFramesView(v: unknown): v is FramesView {
  return (
    isRecord(v) &&
    Array.isArray(v.frames) &&
    v.frames.every((f: unknown) => isRecord(f) && isString(f.path) && Array.isArray(f.revisions) && f.revisions.every(isRevision)) &&
    Array.isArray(v.log) &&
    v.log.every((e: unknown) => isRecord(e) && isString(e.action) && isString(e.reason) && isString(e.target_id))
  );
}

function framesView(value: unknown, url: string): FramesView {
  if (!isFramesView(value)) throw new ApiError('shape', `API frames body is not a FramesView: ${url}`, { url });
  return value;
}

/** A real project's accepted frame revisions and review decisions (OD-A4). */
export async function fetchFrames(projectId: string, options: ApiOptions = {}): Promise<FramesView> {
  const url = `${projectUrl(projectId, options)}/frames`;
  const result = await getJson(url, options.signal);
  if (!result.found) throw new ApiError('http', `API has no frames for this project: ${url}`, { url, status: 404 });
  return framesView(result.value, url);
}

async function frameRevision(url: string, body: unknown, signal?: AbortSignal): Promise<Revision> {
  const value = await postJson(url, body, signal);
  if (!isRevision(value)) throw new ApiError('shape', `API frame body is not a Revision: ${url}`, { url });
  return value;
}

/** A person's Accept of one draft page: its next revision. */
export async function acceptFrame(projectId: string, req: AcceptFrameRequest, options: ApiOptions = {}): Promise<Revision> {
  return frameRevision(`${projectUrl(projectId, options)}/frames/accept`, req, options.signal);
}

/** A person's Reject of one draft page: an audit entry, no revision. */
export async function rejectFrame(projectId: string, req: RejectFrameRequest, options: ApiOptions = {}): Promise<FramesView> {
  const url = `${projectUrl(projectId, options)}/frames/reject`;
  return framesView(await postJson(url, req, options.signal), url);
}

/** A person's Revert: a new revision holding an older one. */
export async function revertFrame(projectId: string, req: RevertFrameRequest, options: ApiOptions = {}): Promise<Revision> {
  return frameRevision(`${projectUrl(projectId, options)}/frames/revert`, req, options.signal);
}

/** Accept a pending proposal against the project's current revision (IMP-04). */
export async function acceptProposal(
  projectId: string,
  proposalId: string,
  options: ApiOptions = {},
): Promise<Revision> {
  const url = `${projectUrl(projectId, options)}/proposals/${encodeURIComponent(proposalId)}/accept`;
  const value = await postJson(url, undefined, options.signal);
  if (!isRevision(value)) {
    throw new ApiError('shape', `API accept body is not a Revision: ${url}`, { url });
  }
  return value;
}

/** Reject a pending proposal with a required reviewer reason (IMP-04). */
export async function rejectProposal(
  projectId: string,
  proposalId: string,
  reason: string,
  options: ApiOptions = {},
): Promise<Rejection> {
  const url = `${projectUrl(projectId, options)}/proposals/${encodeURIComponent(proposalId)}/reject`;
  const value = await postJson(url, { reason }, options.signal);
  if (!isRejection(value)) {
    throw new ApiError('shape', `API reject body is not a Rejection: ${url}`, { url });
  }
  return value;
}

/** Validate and return a hosted run estimate (IMP-09). */
export async function estimateRun(
  projectId: string,
  req: EstimateRunRequest,
  options: ApiOptions = {},
): Promise<RunEstimate> {
  const url = `${projectUrl(projectId, options)}/runs/estimate`;
  const value = await postJson(url, req, options.signal);
  if (!isRunEstimate(value)) {
    throw new ApiError('shape', `API estimate body is not a RunEstimate: ${url}`, { url });
  }
  return value;
}

/** Atomically reserve credits for a hosted run (IMP-09). */
export async function reserveRun(
  projectId: string,
  req: ReserveRunRequest,
  options: ApiOptions = {},
): Promise<Reservation> {
  const url = `${projectUrl(projectId, options)}/runs/reserve`;
  const value = await postJson(url, req, options.signal);
  if (!isReservation(value)) {
    throw new ApiError('shape', `API reserve body is not a Reservation: ${url}`, { url });
  }
  return value;
}

/** The project's holds not settled yet (OD-A3). */
export async function fetchActiveRuns(
  projectId: string,
  options: ApiOptions = {},
): Promise<Reservation[]> {
  const url = `${projectUrl(projectId, options)}/runs/active`;
  const result = await getJson(url, options.signal);
  if (!result.found || !Array.isArray(result.value) || !result.value.every(isReservation)) {
    throw new ApiError('shape', `API active runs body is not a list of Reservations: ${url}`, { url });
  }
  return result.value;
}

/** Current hosted credit usage snapshot for a project (IMP-09). `null` on 404. */
export async function fetchUsage(
  projectId: string,
  options: ApiOptions = {},
): Promise<UsageSnapshot | null> {
  const url = `${projectUrl(projectId, options)}/usage`;
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isUsageSnapshot(result.value)) {
    throw new ApiError('shape', `API usage body is not a UsageSnapshot: ${url}`, { url });
  }
  return result.value;
}

/** Declared model capability registry (IMP-11). */
export async function fetchModels(options: ApiOptions = {}): Promise<ModelCapability[]> {
  const url = `${apiBase(options)}/api/models`;
  const response = await doFetch(url, {
    headers: { accept: 'application/json' },
    signal: options.signal,
  });
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  const value = await parseJson(response, url);
  if (!Array.isArray(value) || !value.every(isModelCapability)) {
    throw new ApiError('shape', `API models body is not a ModelCapability[]: ${url}`, { url });
  }
  return value;
}

/**
 * Validate a GenUI card payload through the fail-closed Rust validator (IMP-10).
 * Both 200 (Ok) and 400/422 (Rejected) return the typed `GenUiValidation` union.
 */
export async function validateGenUi(
  card: unknown,
  options: ApiOptions = {},
): Promise<GenUiValidation> {
  const url = `${apiBase(options)}/api/genui/validate`;
  const response = await doFetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(card),
    signal: options.signal,
  });
  if (!response.ok && response.status !== 400 && response.status !== 422) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, {
      url,
      status: response.status,
      ...(err.code !== undefined ? { code: err.code } : {}),
    });
  }
  const value = await parseJson(response, url);
  if (!isGenUiValidation(value)) {
    throw new ApiError('shape', `API genui body is not a GenUiValidation: ${url}`, { url });
  }
  return value;
}

/** Classify an upstream skill update against a source update policy (IMP-22). */
export async function checkSkillUpdate(
  req: CheckSkillUpdateRequest,
  options: ApiOptions = {},
): Promise<UpdateCheck> {
  const url = `${apiBase(options)}/api/skills/check-update`;
  const value = await postJson(url, req, options.signal);
  if (!isUpdateCheck(value)) {
    throw new ApiError('shape', `API skills check body is not an UpdateCheck: ${url}`, { url });
  }
  return value;
}

/** Build the pure next-request context from explicit chips (IMP-25). */
export async function buildProjectContext(
  projectId: string,
  req: BuildContextRequest,
  options: ApiOptions = {},
): Promise<RequestContext> {
  const url = `${projectUrl(projectId, options)}/context`;
  const value = await postJson(url, req, options.signal);
  if (!isRequestContext(value)) {
    throw new ApiError('shape', `API context body is not a RequestContext: ${url}`, { url });
  }
  return value;
}

/** Seal a deterministic coding handoff manifest for accepted revisions (IMP-24). */
export async function buildHandoffManifest(
  projectId: string,
  req: BuildManifestRequest,
  options: ApiOptions = {},
): Promise<Manifest> {
  const url = `${projectUrl(projectId, options)}/handoff/manifest`;
  const value = await postJson(url, req, options.signal);
  if (!isManifest(value)) {
    throw new ApiError('shape', `API manifest body is not a Manifest: ${url}`, { url });
  }
  return value;
}

/**
 * The build contracts for one id: the named requirements, the recorded evidence and the
 * readiness matrix S37 draws (IMP-33/IMP-37). `null` means the server does not know the id.
 */
export async function fetchContracts(
  projectId: string,
  options: ApiOptions = {},
): Promise<ContractsResponse | null> {
  const url = contractsUrl(projectId, options);
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isContractsResponse(result.value)) {
    throw new ApiError('shape', `API contracts body is not a ContractsResponse: ${url}`, { url });
  }
  return result.value;
}

/** The hash-chained audit view; the head hash is held by the server apart from the log (IMP-31). */
export async function fetchAudit(
  projectId: string,
  options: ApiOptions = {},
): Promise<AuditResponse | null> {
  const url = `${projectUrl(projectId, options)}/audit`;
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isAuditResponse(result.value)) {
    throw new ApiError('shape', `API audit body is not an AuditResponse: ${url}`, { url });
  }
  return result.value;
}

/** The URL the server serves the skills library's own hash-chained audit under (IMP-43). */
export function skillsAuditUrl(options: ApiOptions = {}): string {
  return `${apiBase(options)}/api/skills/audit`;
}

/**
 * The skills library's own audit view (IMP-43). Both audit routes answer the same generated
 * `AuditResponse`, so this reuses the project audit client's shape check. `null` means the server
 * does not serve the chain (404); it is different from a verified but empty chain.
 */
export async function fetchSkillsAudit(
  options: ApiOptions = {},
): Promise<AuditResponse | null> {
  const url = skillsAuditUrl(options);
  const result = await getJson(url, options.signal);
  if (!result.found) return null;
  if (!isAuditResponse(result.value)) {
    throw new ApiError('shape', `API skills audit body is not an AuditResponse: ${url}`, { url });
  }
  return result.value;
}

/** Revert an artifact to an earlier revision's content, writing a new revision (IMP-31). */
export async function revertRevision(
  projectId: string,
  artifact: string,
  to: Revision,
  options: ApiOptions = {},
): Promise<Revision> {
  const url = `${projectUrl(projectId, options)}/revisions/${encodeURIComponent(artifact)}/revert`;
  const value = await postJson(url, { to }, options.signal);
  if (!isRevision(value)) {
    throw new ApiError('shape', `API revert body is not a Revision: ${url}`, { url });
  }
  return value;
}

/** Settle a reserved hosted run at its actual cost (IMP-31). */
export async function settleRun(
  projectId: string,
  req: SettleRunRequest,
  options: ApiOptions = {},
): Promise<Settlement> {
  const url = `${projectUrl(projectId, options)}/runs/settle`;
  const value = await postJson(url, req, options.signal);
  if (!isSettlement(value)) {
    throw new ApiError('shape', `API settle body is not a Settlement: ${url}`, { url });
  }
  return value;
}

/** Mark a project deleted through the 30-day restore window (IMP-29/IMP-31). */
export async function deleteProject(
  projectId: string,
  options: ApiOptions = {},
): Promise<ProjectEntry> {
  const url = `${projectUrl(projectId, options)}/delete`;
  const value = await postJson(url, undefined, options.signal);
  if (!isProjectEntry(value)) {
    throw new ApiError('shape', `API delete body is not a ProjectEntry: ${url}`, { url });
  }
  return value;
}

/** Restore a recently deleted project inside the window (IMP-29/IMP-31). */
export async function restoreProject(
  projectId: string,
  options: ApiOptions = {},
): Promise<ProjectEntry> {
  const url = `${projectUrl(projectId, options)}/restore`;
  const value = await postJson(url, undefined, options.signal);
  if (!isProjectEntry(value)) {
    throw new ApiError('shape', `API restore body is not a ProjectEntry: ${url}`, { url });
  }
  return value;
}

/** Recently deleted entries with the whole-day countdown S27 shows (IMP-31). */
export async function fetchDeletedProjects(
  options: ApiOptions = {},
): Promise<DeletedProjectView[]> {
  const url = `${apiBase(options)}/api/projects/deleted`;
  const result = await getJson(url, options.signal);
  if (!result.found) return [];
  if (!Array.isArray(result.value) || !result.value.every(isDeletedProjectView)) {
    throw new ApiError('shape', `API deleted body is not a DeletedProjectView[]: ${url}`, { url });
  }
  return result.value;
}

/** The S40 library: templates, the user's copies and GitHub sources (IMP-34). */
export async function fetchSkills(options: ApiOptions = {}): Promise<SkillsResponse> {
  const url = `${apiBase(options)}/api/skills`;
  const result = await getJson(url, options.signal);
  if (!result.found) {
    throw new ApiError('http', `API has no skills library: ${url}`, { url, status: 404 });
  }
  if (!isSkillsResponse(result.value)) {
    throw new ApiError('shape', `API skills body is not a SkillsResponse: ${url}`, { url });
  }
  return result.value;
}

/** Make a user-owned copy of a template; the template itself never changes (IMP-34). */
export async function copySkill(
  id: string,
  req: CopySkillRequest,
  options: ApiOptions = {},
): Promise<LibrarySkill> {
  const url = `${apiBase(options)}/api/skills/${encodeURIComponent(id)}/copy`;
  const value = await postJson(url, req, options.signal);
  if (!isLibrarySkill(value)) {
    throw new ApiError('shape', `API skill copy body is not a LibrarySkill: ${url}`, { url });
  }
  return value;
}

/** Edit a user copy, storing a new version; templates and GitHub skills are 409 (IMP-34). */
export async function editSkill(
  id: string,
  req: EditSkillRequest,
  options: ApiOptions = {},
): Promise<LibrarySkill> {
  const url = `${apiBase(options)}/api/skills/${encodeURIComponent(id)}`;
  const value = await putJson(url, req, options.signal);
  if (!isLibrarySkill(value)) {
    throw new ApiError('shape', `API skill edit body is not a LibrarySkill: ${url}`, { url });
  }
  return value;
}

/** Add a public GitHub source, pinned to an exact commit by the server (IMP-34). */
export async function addGithubSkill(
  req: AddGithubSkillRequest,
  options: ApiOptions = {},
): Promise<LibrarySkill> {
  const url = `${apiBase(options)}/api/skills/github`;
  const value = await postJson(url, req, options.signal);
  if (!isLibrarySkill(value)) {
    throw new ApiError('shape', `API github skill body is not a LibrarySkill: ${url}`, { url });
  }
  return value;
}

/** Run an update check: applied updates make a version, held updates keep their diff (IMP-34). */
export async function checkSkillForUpdates(
  id: string,
  req: SkillCheckRequest,
  options: ApiOptions = {},
): Promise<SkillUpdateOutcome> {
  const url = `${apiBase(options)}/api/skills/${encodeURIComponent(id)}/check`;
  const value = await postJson(url, req, options.signal);
  if (!isSkillUpdateOutcome(value)) {
    throw new ApiError('shape', `API skills check body is not a SkillUpdateOutcome: ${url}`, {
      url,
    });
  }
  return value;
}

/** Every version and update decision for one skill, in sequence (IMP-34). */
export async function fetchSkillHistory(
  id: string,
  options: ApiOptions = {},
): Promise<SkillHistoryEntry[]> {
  const url = `${apiBase(options)}/api/skills/${encodeURIComponent(id)}/history`;
  const result = await getJson(url, options.signal);
  if (!result.found) return [];
  if (!Array.isArray(result.value) || !result.value.every(isSkillHistoryEntry)) {
    throw new ApiError('shape', `API skill history body is not a SkillHistoryEntry[]: ${url}`, {
      url,
    });
  }
  return result.value;
}

/** Roll a skill back to any earlier version; the rollback is a new version (IMP-34). */
export async function rollbackSkill(
  id: string,
  version: string,
  options: ApiOptions = {},
): Promise<LibrarySkill> {
  const url = `${apiBase(options)}/api/skills/${encodeURIComponent(id)}/rollback/${encodeURIComponent(version)}`;
  const value = await postJson(url, undefined, options.signal);
  if (!isLibrarySkill(value)) {
    throw new ApiError('shape', `API skill rollback body is not a LibrarySkill: ${url}`, { url });
  }
  return value;
}

// ── Hand-off and export (OD-A6) ──

/** The two bundles: S34's hand-off and S25's export. */
export type BundleKind = 'handoff' | 'export';

function isBundleView(v: unknown): v is BundleView {
  return (
    isRecord(v) &&
    Array.isArray(v.items) &&
    v.items.every((i: unknown) => isRecord(i) && isString(i.id) && isString(i.name) && isString(i.kind) && typeof i.selected === 'boolean') &&
    (v.manifest === null || isManifest(v.manifest)) &&
    Array.isArray(v.files) &&
    v.files.every((f: unknown) => isRecord(f) && isString(f.path) && isNumber(f.bytes) && isString(f.sha256)) &&
    (v.prompt === null || isString(v.prompt)) &&
    (v.last_export === null || (isRecord(v.last_export) && isString(v.last_export.manifest_id) && Array.isArray(v.last_export.changed)))
  );
}

async function bundleView(url: string, body: unknown, signal?: AbortSignal): Promise<BundleView> {
  const value = await postJson(url, body, signal);
  if (!isBundleView(value)) throw new ApiError('shape', `API bundle body is not a BundleView: ${url}`, { url });
  return value;
}

/** What a bundle of a real project would hold; records nothing. */
export function previewBundle(kind: BundleKind, projectId: string, req: HandoffRequest | ExportRequest, options: ApiOptions = {}): Promise<BundleView> {
  return bundleView(`${projectUrl(projectId, options)}/${kind}`, req, options.signal);
}

/** The zip of the manifest the person was looking at; the server records the download. */
export async function downloadBundle(kind: BundleKind, projectId: string, req: SealHandoffRequest | SealExportRequest, options: ApiOptions = {}): Promise<Blob> {
  const url = `${projectUrl(projectId, options)}/${kind}/zip`;
  const response = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal: options.signal });
  if (!response.ok) {
    const err = await readErrorDetails(response);
    throw new ApiError('http', err.message ?? `API answered ${response.status} for ${url}`, { url, status: response.status, ...(err.code !== undefined ? { code: err.code } : {}) });
  }
  return response.blob();
}

/** Records that the agent prompt of a hand-off was copied. */
export function recordHandoffCopy(projectId: string, req: SealHandoffRequest, options: ApiOptions = {}): Promise<BundleView> {
  return bundleView(`${projectUrl(projectId, options)}/handoff/copied`, req, options.signal);
}

/** S60: Run contract checks on demand for one contract or stage, returning updated contracts and evidence. */
export async function runContractChecks(projectId: string, req: RunChecksRequest, options: ApiOptions = {}): Promise<ContractsResponse> {
  const url = `${projectUrl(projectId, options)}/contracts/run`;
  const value = await postJson(url, req, options.signal);
  if (!isContractsResponse(value)) throw new ApiError('shape', `API contracts/run body is not a ContractsResponse: ${url}`, { url });
  return value;
}

/** S60: Attach or detach a linked folder on an own project. */
export async function setProjectLink(projectId: string, req: LinkProjectFolderRequest, options: ApiOptions = {}): Promise<LiveProjectView> {
  const url = `${projectUrl(projectId, options)}/link`;
  const value = await putJson(url, req, options.signal);
  return value as LiveProjectView;
}

/** S63: Fetch persisted PRD interview state for a real project. */
export async function fetchInterview(projectId: string, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/interview`;
  const res = await getJson(url, options.signal);
  if (!res.found) throw new ApiError('http', `Interview not found: ${url}`, { url, status: 404 });
  return res.value as InterviewState;
}

/** S63: Start (or update idea and start) the PRD interview. */
export async function startInterviewRun(projectId: string, req: StartInterviewRequest = {}, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/start`;
  const value = await postJson(url, req, options.signal);
  return value as InterviewState;
}

/** S63: Record one answer (or skip) and advance to the next question. */
export async function answerInterview(projectId: string, req: AnswerInterviewRequest, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/answer`;
  const value = await postJson(url, req, options.signal);
  return value as InterviewState;
}

/** S63: Stop the interview ("Enough, write the PRD") and compile prd.md. */
export async function generatePrd(projectId: string, req: GeneratePrdRequest = {}, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/prd`;
  const value = await postJson(url, req, options.signal);
  return value as InterviewState;
}

/** S63: Accept the PRD draft into Planning and Specification (commits PRD.md locally if linked). */
export async function acceptPrdDraft(projectId: string, req: AcceptPrdRequest = {}, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/prd/accept`;
  const value = await postJson(url, req, options.signal);
  return value as InterviewState;
}

/** S63: Reopen the interview from the PRD draft. */
export async function backToInterview(projectId: string, options: ApiOptions = {}): Promise<InterviewState> {
  const url = `${projectUrl(projectId, options)}/planning/back`;
  const value = await postJson(url, {}, options.signal);
  return value as InterviewState;
}

/** 03 Ticket breakdown: fetch stored proposal, acceptance state, and tickets for a real project. */
export async function fetchBreakdown(projectId: string, options: ApiOptions = {}): Promise<BreakdownView> {
  const url = `${projectUrl(projectId, options)}/breakdown`;
  const res = await getJson(url, options.signal);
  if (!res.found) throw new ApiError('http', `Breakdown not found: ${url}`, { url, status: 404 });
  return res.value as BreakdownView;
}

/** 03 Ticket breakdown: rebuild deterministic ticket proposal from the accepted spec revision. */
export async function proposeBreakdown(projectId: string, options: ApiOptions = {}): Promise<BreakdownView> {
  const url = `${projectUrl(projectId, options)}/breakdown/propose`;
  const value = await postJson(url, {}, options.signal);
  return value as BreakdownView;
}

/** 03 Ticket breakdown: accept the current proposal, writing tickets and deriving one contract per ticket. */
export async function acceptBreakdown(projectId: string, req: AcceptBreakdownRequest = {}, options: ApiOptions = {}): Promise<BreakdownView> {
  const url = `${projectUrl(projectId, options)}/breakdown/accept`;
  const value = await postJson(url, req, options.signal);
  return value as BreakdownView;
}

/** S90-S93 Living Vision Sync: fetch persisted vision certainty, connectors, proposals and contradictions. */
export async function fetchVisionSync(projectId: string, options: ApiOptions = {}): Promise<VisionSyncState> {
  const url = `${projectUrl(projectId, options)}/vision`;
  const res = await getJson(url, options.signal);
  if (!res.found) throw new ApiError('http', `Vision sync not found: ${url}`, { url, status: 404 });
  return res.value as VisionSyncState;
}

/** S91 Living Vision Sync: idempotently ingest and scrub session evidence spans. */
export async function scanVisionSessions(
  projectId: string,
  req: ScanSessionsRequest = { spans: [] },
  options: ApiOptions = {},
): Promise<ScanSessionsResult> {
  const url = `${projectUrl(projectId, options)}/sessions/scan`;
  const value = await postJson(url, req, options.signal);
  return value as ScanSessionsResult;
}

/** S90 Living Vision Sync: accept a T1 proposal into T2 state (returns 409 if already accepted). */
export async function acceptVisionProposal(
  projectId: string,
  vdpId: string,
  options: ApiOptions = {},
): Promise<VisionSyncState> {
  const url = `${projectUrl(projectId, options)}/vision/proposals/${encodeURIComponent(vdpId)}/accept`;
  const value = await postJson(url, {}, options.signal);
  return value as VisionSyncState;
}

/** S90 Living Vision Sync: fork a T1 proposal as a non-mutating What-If branch. */
export async function forkVisionProposal(
  projectId: string,
  vdpId: string,
  options: ApiOptions = {},
): Promise<VisionSyncState> {
  const url = `${projectUrl(projectId, options)}/vision/proposals/${encodeURIComponent(vdpId)}/fork`;
  const value = await postJson(url, {}, options.signal);
  return value as VisionSyncState;
}

/** S90 Living Vision Sync: revert a T1/T2/What-If proposal in one step back to Pending T1. */
export async function undoVisionProposal(
  projectId: string,
  vdpId: string,
  options: ApiOptions = {},
): Promise<VisionSyncState> {
  const url = `${projectUrl(projectId, options)}/vision/proposals/${encodeURIComponent(vdpId)}/undo`;
  const value = await postJson(url, {}, options.signal);
  return value as VisionSyncState;
}

/** S90 Living Vision Sync: resolve an open contradiction (+5 hygiene points). */
export async function resolveVisionContradiction(
  projectId: string,
  cnfId: string,
  req: ResolveContradictionRequest,
  options: ApiOptions = {},
): Promise<VisionSyncState> {
  const url = `${projectUrl(projectId, options)}/vision/contradictions/${encodeURIComponent(cnfId)}/resolve`;
  const value = await postJson(url, req, options.signal);
  return value as VisionSyncState;
}

/** Stage 08 Deployment (S72): read per-app local autodeploy status (port, launchd state, probe & recent logs). */
export async function fetchLinkAutodeploy(id: string, options: ApiOptions = {}): Promise<AutodeployStatusView> {
  const url = linkUrl(options, id, '/autodeploy');
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !isNumber(v.port)) throw shape(url, 'AutodeployStatusView');
  return v as AutodeployStatusView;
}

/** Stage 08 Deployment (S72): read recent lines from the per-app deploy log. */
export async function fetchLinkAutodeployLogs(
  id: string,
  lines = 60,
  options: ApiOptions = {},
): Promise<AutodeployLogsView> {
  const url = linkUrl(options, id, '/autodeploy/logs?lines=' + encodeURIComponent(String(lines)));
  const result = await getJson(url, options.signal);
  const v = result.found ? result.value : null;
  if (!isRecord(v) || !Array.isArray(v.lines)) throw shape(url, 'AutodeployLogsView');
  return v as AutodeployLogsView;
}

/** Stage 08 Deployment (S72): trigger one-click local build, launchd boot and health probe. */
export async function deployLinkAutodeploy(
  id: string,
  req: AutodeployRunRequest = { watch: false, allowDirty: false },
  options: ApiOptions = {},
): Promise<AutodeployActionResult> {
  const url = linkUrl(options, id, '/autodeploy/deploy');
  const v = await postJson(url, req, options.signal);
  if (!isRecord(v) || !isRecord(v.status)) throw shape(url, 'AutodeployActionResult');
  return v as AutodeployActionResult;
}

/** Stage 08 Deployment (S72): stop and remove the per-app local launchd service and watcher. */
export async function stopLinkAutodeploy(id: string, options: ApiOptions = {}): Promise<AutodeployActionResult> {
  const url = linkUrl(options, id, '/autodeploy/stop');
  const v = await postJson(url, {}, options.signal);
  if (!isRecord(v) || !isRecord(v.status)) throw shape(url, 'AutodeployActionResult');
  return v as AutodeployActionResult;
}
