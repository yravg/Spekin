// Stage-wide Cmd/Ctrl+K jump targets across all 8 stages, sub-artifacts, requirements (R-xx),
// contracts (C-xx), tickets (T-xx), Living Vision Sync (S90-S93), design boards and project files.
import { useSyncExternalStore } from 'react';
import type { BreakdownView, ContractsResponse } from '@spekin/contracts';
import { STAGE_LABELS } from '../data/linked-project';
import {
  isDemoProjectId,
  REAL_SAMPLE_PROJECT_ID,
  SAMPLE_PROJECT_ID,
  sampleData,
  type StageId,
} from '../data/source';
import { classifyDesignFiles, cleanFiles } from '../linked/linked-helpers';
import { encodeRelPath } from '../stage-layout/parse-board-html';
import { STAGE_ORDER, type StageKind, type StageReader, type StageView } from '../stage-layout/stage-data';
import type { PaletteEntry } from './palette-order';

export type PaletteScope = 'all' | 'stages' | 'artifacts' | 'files' | 'screens' | 'projects';

export const PALETTE_SCOPES: readonly { id: PaletteScope; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'stages', label: 'Stages' },
  { id: 'artifacts', label: 'Artifacts' },
  { id: 'files', label: 'Files' },
  { id: 'screens', label: 'Windows' },
  { id: 'projects', label: 'Projects' },
];

export interface StagePaletteSnapshot {
  kind: StageKind;
  stage: StageId;
  stageName: string;
  view: StageView | null;
  reader: StageReader | null;
}

let currentSnapshot: StagePaletteSnapshot | null = null;
const listeners = new Set<() => void>();

export function publishStagePalette(next: StagePaletteSnapshot | null): void {
  currentSnapshot = next;
  for (const fn of listeners) fn();
}

export function getStagePaletteSnapshot(): StagePaletteSnapshot | null {
  return currentSnapshot;
}

export function subscribeStagePalette(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useStagePalette(): StagePaletteSnapshot | null {
  return useSyncExternalStore(subscribeStagePalette, getStagePaletteSnapshot, getStagePaletteSnapshot);
}

export interface ParsedRequirement {
  id: string;
  title: string;
}

/** Extract requirement headings such as `## R-01: Court booking grid` or `### R-WF-11 — Stage routing`. */
export function extractSpecRequirements(markdown: string | null | undefined): ParsedRequirement[] {
  if (!markdown) return [];
  const seen = new Set<string>();
  const out: ParsedRequirement[] = [];
  const re = /^#{1,4}\s+(R-[A-Z0-9-]+)(?:\s*[:—–-]\s*|\s+)(.+)$/gm;
  for (const m of markdown.matchAll(re)) {
    const id = (m[1] ?? '').trim();
    const title = (m[2] ?? '').trim().replace(/\*+/g, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: title || id });
  }
  return out;
}

export interface StageJumpTarget {
  entry: PaletteEntry;
  to: string;
  itemScope: 'stages' | 'artifacts' | 'files' | 'screens';
}

const STAGE_NUM: Record<StageId, string> = {
  planning: '01',
  spec: '02',
  design: '03',
  frontend: '04',
  backend: '05',
  integration: '06',
  testing: '07',
  deploy: '08',
};

const STAGE_KW: Record<StageId, string> = {
  planning: 'stage 01 planning prd interview decisions pitch breakdown',
  spec: 'stage 02 spec specification requirements adr glossary export',
  design: 'stage 03 design boards frames canvas references style tokens handoff',
  frontend: 'stage 04 frontend ui components modules contracts',
  backend: 'stage 05 backend server rust api contracts database',
  integration: 'stage 06 integration wiring e2e contracts',
  testing: 'stage 07 testing verification review report proofs checks',
  deploy: 'stage 08 deploy deployment release live site push tags',
};

const MAX_INDEXED_FILES = 150;

export interface BuildStageTargetsInput {
  /** Active `/p/:project` id (decoded), or null when on `/l/:link` or outside a project. */
  projectId: string | null;
  /** Active `/l/:link` id (decoded), or null when not on a linked project route. */
  linkId: string | null;
  /** Current location search string (e.g. `?view=stage`). */
  search?: string;
  /** Live mode (`dataMode() === 'api'`). */
  live: boolean;
  /** Snapshot published by the mounted `StageLayout`, if any. */
  snapshot: StagePaletteSnapshot | null;
  /** Parsed R-IDs read asynchronously from the active project's spec/PRD markdown. */
  parsedReqs?: ParsedRequirement[];
  /** Spec file path inside a linked project if one was matched (e.g. `docs/PRD.md`). */
  specFilePath?: string | null;
  /** Live contracts fetched for a native live project. */
  liveContracts?: ContractsResponse | null;
  /** Live ticket breakdown fetched for a native live project. */
  liveBreakdown?: BreakdownView | null;
}

export function buildStageJumpTargets(input: BuildStageTargetsInput): StageJumpTarget[] {
  const { projectId, linkId, search = '', live, snapshot, parsedReqs = [], specFilePath, liveContracts, liveBreakdown } = input;
  if (!projectId && !linkId) return [];

  const out: StageJumpTarget[] = [];
  const view = snapshot?.view ?? null;
  const activeStage = snapshot?.stage ?? null;

  // ---- 1. Linked folder route (/l/:link) ----
  if (linkId) {
    const base = '/l/' + encodeURIComponent(linkId);
    const curStage = activeStage ?? view?.currentStage ?? 'planning';

    for (const sid of STAGE_ORDER) {
      const num = STAGE_NUM[sid];
      const stageRow = view?.stages.find((s) => s.id === sid);
      const label = (STAGE_LABELS[sid] ?? stageRow?.name ?? sid).replace(/^\d+\s+/, '');
      const filesCount = stageRow ? cleanFiles(stageRow.files).length : 0;
      const parts: string[] = ['Stage ' + num];
      if (sid === curStage) parts.push('current');
      if (filesCount > 0) parts.push(filesCount + (filesCount === 1 ? ' file' : ' files'));
      out.push({
        itemScope: 'stages',
        to: base + '?stage=' + sid,
        entry: {
          id: 'stg:l:' + linkId + ':' + sid,
          kind: 'item',
          n: num,
          label: num + ' ' + label,
          sub: parts.join(' · '),
          kw: STAGE_KW[sid] + ' go jump stage',
        },
      });
    }

    out.push({
      itemScope: 'artifacts',
      to: base + '?stage=' + encodeURIComponent(curStage) + '&tab=files',
      entry: {
        id: 'art:l:' + linkId + ':files',
        kind: 'item',
        n: 'FILES',
        label: 'Files explorer',
        sub: 'Browse all folders and source files in this linked repository',
        kw: 'files explorer tree folder browse source code',
      },
    });
    out.push({
      itemScope: 'artifacts',
      to: base + '?stage=' + encodeURIComponent(curStage) + '&tab=organise',
      entry: {
        id: 'art:l:' + linkId + ':organise',
        kind: 'item',
        n: 'S64',
        label: 'Codebase organiser',
        sub: 'Deep-module structure audit, move plan and safe rollback',
        kw: 'organise organize s64 structure audit move plan refactor',
      },
    });

    for (const req of parsedReqs) {
      const to = specFilePath
        ? base + '?stage=spec&file=' + encodeURIComponent(specFilePath)
        : base + '?stage=spec';
      out.push({
        itemScope: 'artifacts',
        to,
        entry: {
          id: 'req:l:' + linkId + ':' + req.id,
          kind: 'item',
          n: req.id,
          label: req.title,
          sub: 'Requirement · 02 Specification' + (specFilePath ? ' · ' + specFilePath : ''),
          kw: 'requirement spec prd ' + req.id.toLowerCase(),
        },
      });
    }

    if (view) {
      const allFiles = view.stages.flatMap((s) => cleanFiles(s.files));
      const boards = classifyDesignFiles(allFiles).boards;
      for (const b of boards) {
        const name = b.split('/').pop() ?? b;
        out.push({
          itemScope: 'artifacts',
          to: base + '?stage=design&board=' + encodeURIComponent(b),
          entry: {
            id: 'brd:l:' + linkId + ':' + b,
            kind: 'item',
            n: 'BRD',
            label: name,
            sub: 'Design board · 03 Design · ' + b,
            kw: 'board canvas design frame html ' + b.toLowerCase(),
          },
        });
      }

      for (const taskGroup of view.tasks) {
        for (const [idx, item] of taskGroup.items.entries()) {
          out.push({
            itemScope: 'artifacts',
            to: base + '?stage=planning&file=' + encodeURIComponent(taskGroup.path),
            entry: {
              id: 'tsk:l:' + linkId + ':' + taskGroup.path + ':' + idx,
              kind: 'item',
              n: item.done ? 'DONE' : 'TODO',
              label: item.text,
              sub: 'Task · ' + taskGroup.path,
              kw: 'task checklist todo ' + taskGroup.path.toLowerCase(),
            },
          });
        }
      }

      let count = 0;
      const seenFiles = new Set<string>();
      for (const st of view.stages) {
        const stLabel = STAGE_LABELS[st.id] ?? st.name;
        for (const f of cleanFiles(st.files)) {
          if (seenFiles.has(f)) continue;
          seenFiles.add(f);
          count += 1;
          if (count > MAX_INDEXED_FILES) break;
          out.push({
            itemScope: 'files',
            to: base + '?stage=' + encodeURIComponent(st.id) + '&file=' + encodeURIComponent(f),
            entry: {
              id: 'fil:l:' + linkId + ':' + f,
              kind: 'item',
              n: 'FILE',
              label: f,
              sub: stLabel,
              kw: 'file open view ' + st.id + ' ' + f.split('/').join(' ').toLowerCase(),
            },
          });
        }
        if (count > MAX_INDEXED_FILES) break;
      }
    }

    return out;
  }

  // ---- 2. Project route (/p/:project/...) ----
  const pid = projectId!;
  const enc = encodeURIComponent(pid);
  const base = '/p/' + enc;
  const isDemo = pid === SAMPLE_PROJECT_ID || isDemoProjectId(pid);
  const isRealSample = pid === REAL_SAMPLE_PROJECT_ID;
  const isNativeLive = live && !isDemo && !isRealSample;
  const keepStageView = !isNativeLive && !isRealSample && new URLSearchParams(search).get('view') === 'stage';
  const stageSuffix = keepStageView ? '?view=stage' : '';

  // 2a. All 8 Stages
  for (const sid of STAGE_ORDER) {
    const num = STAGE_NUM[sid];
    const stageRow = view?.stages.find((s) => s.id === sid);
    const cleanName = (STAGE_LABELS[sid] ?? stageRow?.name ?? sid).replace(/^\d+\s+/, '');
    const filesCount = stageRow ? cleanFiles(stageRow.files).length : 0;
    const parts: string[] = ['Stage ' + num];
    if (sid === activeStage) parts.push('current');
    if (filesCount > 0) parts.push(filesCount + (filesCount === 1 ? ' file' : ' files'));
    out.push({
      itemScope: 'stages',
      to: base + '/' + sid + stageSuffix,
      entry: {
        id: 'stg:p:' + pid + ':' + sid,
        kind: 'item',
        n: num,
        label: num + ' ' + cleanName,
        sub: parts.join(' · '),
        kw: STAGE_KW[sid] + ' go jump stage',
      },
    });
  }

  // 2b. Sub-artifacts & Cross-Stage Views (including S90-S93 Living Vision Sync)
  const subViews: { id: string; n: string; label: string; sub: string; kw: string; to: string }[] = [
    {
      id: 'decisions',
      n: '01',
      label: 'Decision log',
      sub: '01 Planning · Answered questions and open decisions',
      kw: 'planning artifact decisions log answers interview',
      to: base + '/planning?artifact=decisions',
    },
    {
      id: 'pitch',
      n: '01',
      label: 'Pitch',
      sub: '01 Planning · Scope, problem and appetite pitch',
      kw: 'planning artifact pitch summary scope',
      to: base + '/planning?artifact=pitch',
    },
    {
      id: 'tickets',
      n: '01',
      label: 'Ticket breakdown',
      sub: '01 Planning · Proposed and accepted implementation tickets',
      kw: 'planning artifact tickets breakdown slices board backlog',
      to: base + '/planning?artifact=tickets',
    },
    {
      id: 'spec-files',
      n: '02',
      label: 'Specification files',
      sub: '02 Specification · Browse PRD and spec markdown in Files',
      kw: 'spec files explorer prd markdown',
      to: base + '/spec' + (isDemo ? '?view=stage&tab=files' : '?tab=files'),
    },
    ...(isRealSample
      ? []
      : [
          {
            id: 'records',
            n: '02',
            label: 'ADRs & glossary',
            sub: '02 Specification · Architectural decisions and domain terms',
            kw: 'spec records adr glossary terms architecture',
            to: base + '/spec/records?type=glossary',
          },
          {
            id: 'export',
            n: '02',
            label: 'Export specification bundle',
            sub: '02 Specification · Markdown, zip and yravgbuilder bundle',
            kw: 'spec export download markdown zip yravgbuilder',
            to: base + '/spec/export',
          },
        ]),
    {
      id: 'frames',
      n: '03',
      label: 'Design frames',
      sub: '03 Design · Generated UI frames and boards',
      kw: 'design artifact frames canvas boards ui',
      to: base + '/design?artifact=frames',
    },
    {
      id: 'references',
      n: '03',
      label: 'Design references',
      sub: '03 Design · Uploaded screenshots and inspiration',
      kw: 'design artifact references intake screenshots images',
      to: base + '/design?artifact=references',
    },
    {
      id: 'style',
      n: '03',
      label: 'Style & tokens',
      sub: '03 Design · Palette, typography and spacing tokens',
      kw: 'design artifact style tokens theme colours typography',
      to: base + '/design?artifact=style',
    },
    ...(isRealSample
      ? []
      : [
          {
            id: 'design-system',
            n: '03',
            label: 'Design system & GAP register',
            sub: '03 Design · Component kit and design-system gaps',
            kw: 'design system kit components gap register tokens',
            to: base + '/design/system',
          },
        ]),
    {
      id: 'handoff',
      n: '03',
      label: 'Coding hand-off',
      sub: '03 Design · Sealed frames and spec bundle for coding agents',
      kw: 'design artifact handoff hand-off coding agent bundle',
      to: base + '/design?artifact=handoff',
    },
    {
      id: 'vision-hub',
      n: 'S90',
      label: 'Living Vision Hub',
      sub: 'Living Vision Sync · Goal certainty meter, delta proposals and contradictions',
      kw: 'living vision sync hub certainty delta proposals contradictions s90',
      to: base + '/vision',
    },
    {
      id: 'vision-sessions',
      n: 'S91',
      label: 'Living Vision · Session connectors',
      sub: 'Living Vision Sync · Claude, Orca, Gemini & Aside backfill and redaction audit',
      kw: 'living vision sessions connectors backfill transcript redaction s91',
      to: base + '/vision?tab=sessions',
    },
    {
      id: 'vision-canvas',
      n: 'S92',
      label: 'Living Vision · Live canvas & worktrees',
      sub: 'Living Vision Sync · Worktree F-ID collision guard and MCP hooks',
      kw: 'living vision canvas worktree collision guard fid mcp s92',
      to: base + '/vision?tab=canvas',
    },
    {
      id: 'vision-mobile',
      n: 'S93',
      label: 'Living Vision · Mobile triage & RLVR gate',
      sub: 'Living Vision Sync · Mobile triage, session search and RLVR certificate verifier',
      kw: 'living vision mobile triage rlvr certificate verifier search s93',
      to: base + '/vision?tab=mobile',
    },
  ];

  for (const sv of subViews) {
    out.push({
      itemScope: 'artifacts',
      to: sv.to,
      entry: {
        id: 'sub:p:' + pid + ':' + sv.id,
        kind: 'item',
        n: sv.n,
        label: sv.label,
        sub: sv.sub,
        kw: sv.kw,
      },
    });
  }

  // 2c. Requirements (R-xx), Contracts (C-xx), and Tickets (T-xx)
  const seenReqIds = new Set<string>();
  for (const req of parsedReqs) {
    seenReqIds.add(req.id);
    out.push({
      itemScope: 'artifacts',
      to: specFilePath
        ? base + '/spec' + (isDemo ? '?view=stage&file=' : '?file=') + encodeURIComponent(specFilePath)
        : base + '/spec',
      entry: {
        id: 'req:p:' + pid + ':' + req.id,
        kind: 'item',
        n: req.id,
        label: req.title,
        sub: 'Requirement · 02 Specification',
        kw: 'requirement spec prd ' + req.id.toLowerCase(),
      },
    });
  }

  if (isNativeLive) {
    const tickets = liveBreakdown?.tickets?.length
      ? liveBreakdown.tickets
      : (liveBreakdown?.proposal?.tickets ?? []);
    for (const t of tickets) {
      out.push({
        itemScope: 'artifacts',
        to: base + '/planning?artifact=tickets',
        entry: {
          id: 'tkt:p:' + pid + ':' + t.id,
          kind: 'item',
          n: t.id,
          label: t.title,
          sub: 'Ticket · ' + t.requirement + ' · ' + t.lane,
          kw: 'ticket breakdown slice ' + t.id.toLowerCase() + ' ' + t.requirement.toLowerCase() + ' ' + t.lane,
        },
      });
    }

    if (liveContracts?.contracts?.length) {
      const metSet = new Set(
        liveContracts.matrix.filter((m) => m.status === 'met').map((m) => m.contract + '::' + m.check),
      );
      for (const c of liveContracts.contracts) {
        const targetStage = c.stage ?? 'backend';
        const met = c.checks.length > 0 && c.checks.every((k) => metSet.has(c.id + '::' + k.name));
        out.push({
          itemScope: 'artifacts',
          to: base + '/' + targetStage,
          entry: {
            id: 'cnt:p:' + pid + ':' + c.id,
            kind: 'item',
            n: c.id,
            label: c.title,
            sub: 'Contract · ' + (STAGE_LABELS[targetStage] ?? targetStage) + ' · ' + (met ? 'Met' : 'Open'),
            kw: 'contract check verification ' + c.id.toLowerCase() + ' ' + targetStage,
          },
        });
      }
    }
  } else if (isRealSample) {
    for (const [rid, title] of sampleData.REAL_SPEC) {
      if (seenReqIds.has(rid)) continue;
      out.push({
        itemScope: 'artifacts',
        to: base + '/spec',
        entry: {
          id: 'req:p:' + pid + ':' + rid,
          kind: 'item',
          n: rid,
          label: title,
          sub: 'Requirement · 02 Specification',
          kw: 'requirement spec ' + rid.toLowerCase(),
        },
      });
    }
    for (const [tid, title, stg] of sampleData.REAL_TICKETS) {
      out.push({
        itemScope: 'artifacts',
        to: base + '/planning?artifact=tickets',
        entry: {
          id: 'tkt:p:' + pid + ':' + tid,
          kind: 'item',
          n: tid,
          label: title,
          sub: 'Ticket · ' + stg,
          kw: 'ticket breakdown ' + tid.toLowerCase() + ' ' + stg.toLowerCase(),
        },
      });
    }
    for (const [cid, stg, title, tone] of sampleData.REAL_CONTRACTS) {
      out.push({
        itemScope: 'artifacts',
        to: base + '/' + stg,
        entry: {
          id: 'cnt:p:' + pid + ':' + cid,
          kind: 'item',
          n: cid,
          label: title,
          sub: 'Contract · ' + (STAGE_LABELS[stg] ?? stg) + ' · ' + (tone === 'ok' ? 'Met' : 'Open'),
          kw: 'contract check ' + cid.toLowerCase() + ' ' + stg,
        },
      });
    }
  } else if (isDemo) {
    for (const r of sampleData.REQS) {
      if (seenReqIds.has(r.id)) continue;
      out.push({
        itemScope: 'artifacts',
        to: base + '/spec?depth=detailed',
        entry: {
          id: 'req:p:' + pid + ':' + r.id,
          kind: 'item',
          n: r.id,
          label: r.t,
          sub: 'Requirement · ' + r.sub,
          kw: 'requirement spec ' + r.id.toLowerCase(),
        },
      });
    }
    for (const [tid, title, slice, status] of sampleData.GAPA_SLICES) {
      const detail = tid === 'T-05' || tid === 'T-08';
      out.push({
        itemScope: 'artifacts',
        to: detail ? base + '/planning?artifact=ticket-' + tid : base + '/planning?artifact=tickets',
        entry: {
          id: 'tkt:p:' + pid + ':' + tid,
          kind: 'item',
          n: tid,
          label: title,
          sub: 'Ticket · ' + slice + ' · ' + status,
          kw: 'ticket slice backlog ' + tid.toLowerCase() + ' ' + slice.toLowerCase(),
        },
      });
    }
    for (const [idx, c] of sampleData.DELIVERY_CONTRACTS.entries()) {
      out.push({
        itemScope: 'artifacts',
        to: base + '/backend?view=contracts',
        entry: {
          id: 'cnt:p:' + pid + ':' + idx + ':' + c.name,
          kind: 'item',
          n: c.n,
          label: c.name,
          sub: 'Contract · ' + c.stage + ' · ' + c.st[1],
          kw: 'contract check ' + c.n.toLowerCase() + ' ' + c.kind.toLowerCase(),
        },
      });
    }
  }

  // 2d. Design Boards & Project Files from StageLayout view
  if (view) {
    const allFiles = view.stages.flatMap((s) => cleanFiles(s.files));
    const boards = classifyDesignFiles(allFiles).boards;
    for (const b of boards) {
      const name = b.split('/').pop() ?? b;
      const to = isDemo
        ? base + '/design?view=stage&file=' + encodeURIComponent(b)
        : base + '/design?board=' + encodeRelPath(b);
      out.push({
        itemScope: 'artifacts',
        to,
        entry: {
          id: 'brd:p:' + pid + ':' + b,
          kind: 'item',
          n: 'BRD',
          label: name,
          sub: 'Design board · 03 Design · ' + b,
          kw: 'board canvas design frame html ' + b.toLowerCase(),
        },
      });
    }

    let count = 0;
    const seenFiles = new Set<string>();
    for (const st of view.stages) {
      const stLabel = STAGE_LABELS[st.id] ?? st.name;
      for (const f of cleanFiles(st.files)) {
        if (seenFiles.has(f)) continue;
        seenFiles.add(f);
        count += 1;
        if (count > MAX_INDEXED_FILES) break;
        const fileHref = isDemo
          ? base + '/' + st.id + '?view=stage&file=' + encodeURIComponent(f)
          : base + '/' + st.id + '?file=' + encodeURIComponent(f);
        out.push({
          itemScope: 'files',
          to: fileHref,
          entry: {
            id: 'fil:p:' + pid + ':' + f,
            kind: 'item',
            n: 'FILE',
            label: f,
            sub: stLabel,
            kw: 'file open view ' + st.id + ' ' + f.split('/').join(' ').toLowerCase(),
          },
        });
      }
      if (count > MAX_INDEXED_FILES) break;
    }
  }

  return out;
}

/** Direct Cmd/Ctrl+K shortcuts for Enterprise (S81-S84) tabs so keyword searches jump without needing screen numbers. */
export function buildEnterpriseShortcuts(): StageJumpTarget[] {
  const items: [string, string, string, string, string, string][] = [
    ['ent:s81:mcp', 'S81', 'Spekin MCP server & bearer token', 'JSON-RPC 2.0 endpoint (/api/mcp) and spk_mcp_ token controls', 'mcp jsonrpc token connector claude cursor aside s81', '/settings/ai?tab=mcp'],
    ['ent:s81:provider', 'S81', 'LLM provider connection probe', 'Test Anthropic, OpenAI, OpenRouter or local HTTP model health', 'llm provider probe test connection openai anthropic openrouter qwen s81', '/settings/ai?tab=provider'],
    ['ent:s81:skills', 'S81', 'Workspace skills library', 'Run slash skills (/grill-spec) to emit reviewable proposals', 'skills library slash grill-spec templates github s81', '/settings/ai?tab=skills'],
    ['ent:s82:diff', 'S82', 'Isolated worktree diff proposals', 'Dirty-tree-safe git worktree coding proposals on linked repos', 'worktree diff proposal git branch patch s82', '/settings/worktree?tab=diff'],
    ['ent:s82:checks', 'S82', 'Real check gate & runner', 'Execute npm, cargo and contract checks with live pass/fail logs', 'checks gate runner test lint clippy vitest s82', '/settings/worktree?tab=checks'],
    ['ent:s82:release', 'S82', 'SemVer releases & deploy webhooks', 'Cut signed SemVer tags and HMAC-SHA256 deploy webhooks', 'release semver tag webhook hmac deploy s82', '/settings/worktree?tab=release'],
    ['ent:s83:rbac', 'S83', 'Enterprise RBAC & seats', 'Five-role access control (Owner, Admin, Editor, Reviewer, Viewer)', 'rbac roles permissions seats members team access s83', '/settings/enterprise?tab=rbac'],
    ['ent:s83:sso', 'S83', 'OIDC Single Sign-On', 'Configure enterprise OIDC / SAML identity provider & callback', 'oidc sso saml okta keycloakentra single sign on s83', '/settings/enterprise?tab=sso'],
    ['ent:s83:freeze', 'S83', 'Baseline freeze lock', 'Lock specification revisions during client review gates', 'baseline freeze lock unlock spec change order s83', '/settings/enterprise?tab=freeze'],
    ['ent:s83:audit', 'S83', 'Signed SHA-256 audit export', 'Download tamper-evident JSON/CSV compliance audit bundles', 'audit export compliance sha256 log csv json s83', '/settings/enterprise?tab=audit'],
    ['ent:s83:brand', 'S83', 'Brand kit & export watermark', 'Customise organisation palette swatches and confidential watermarks', 'brand kit watermark colours logo export theme s83', '/settings/enterprise?tab=brand'],
    ['ent:s84:plans', 'S84', 'Commercial plans & enterprise quote', 'USD / IDR pricing tiers, 14-day Pro trial and proforma quotes', 'plans pricing billing quote proforma trial midtrans qris stripe s84', '/settings/billing?tab=plans'],
    ['ent:s84:license', 'S84', 'SPK1 offline license engine', 'Activate air-gapped ECDSA P-256 SPK1 license keys', 'spk1 license key offline airgapped ecdsa p256 quota s84', '/settings/billing?tab=license'],
    ['ent:s84:legal', 'S84', 'Bilingual legal: UU PDP, GDPR, DPA & SLA', 'English & Bahasa Indonesia Terms, Privacy, DPA and SLA', 'legal privacy terms uu pdp gdpr dpa sla bahasa indonesia s84', '/settings/billing?tab=privacy'],
  ];
  return items.map(([id, n, label, sub, kw, to]) => ({
    itemScope: 'screens',
    to,
    entry: {
      id,
      kind: 'setting',
      n,
      label,
      sub,
      kw,
    },
  }));
}
