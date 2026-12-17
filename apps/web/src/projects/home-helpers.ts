import type { StageTone } from '@spekin/contracts';
import type { LinkedFolder } from '../data/links';
import type { LiveProject } from '../data/live';
import type { SampleIntakeProject } from '../data/source';
import { DOMAINS, type CreateDomain } from './ProjectsHome';
import { STAGE_NAMES, summaryDotTone } from './StageProgress';

export const IDEA_MAX = 4000;

export const STARTER_PROMPTS: Record<CreateDomain, string> = {
  dashboard:
    'Build an executive KPI dashboard with real-time variance cards, filterable tables, and drill-down trend charts from our operational data.',
  engineering:
    'Build an engineering workspace to review drawings, technical specifications, revision registers, and model issues across disciplines.',
  control:
    'Build a project control workspace tracking schedule milestones, cost variance, progress S-curves, and EAC forecasts by work package.',
  finance:
    'Build a finance and stock workspace managing budgets, purchase orders, invoice approvals, and inventory reorder alerts.',
};

const STARTER_SET = new Set<string>(Object.values(STARTER_PROMPTS));

/** Applies a domain starter prompt only when the box is empty or holds another unmodified starter. */
export function applyDomainStarter(currentIdea: string, nextDomain: CreateDomain): string {
  const trimmed = currentIdea.trim();
  if (!trimmed || STARTER_SET.has(trimmed)) {
    return STARTER_PROMPTS[nextDomain];
  }
  return currentIdea;
}

export interface PromptAttachment {
  id: string;
  name: string;
  size: number;
  kind: 'image' | 'doc' | 'code';
  mime?: string;
  previewUrl?: string;
  excerpt?: string;
  base64?: string;
  text?: string;
}

/** Rejects PDF streams, NUL-containing bytes, or binary blobs so they never leak into idea text. */
export function isBinaryTextExcerpt(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed) return false;
  if (trimmed.startsWith('%PDF')) return true;
  let bad = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0) return true;
    if ((code < 9 || (code > 13 && code < 32)) || code === 0xfffd) bad += 1;
  }
  return bad / text.length > 0.05;
}

export function attachmentKind(name: string, mime = ''): PromptAttachment['kind'] {
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(name)) return 'image';
  if (/\.(ts|tsx|js|jsx|rs|css|html|json|yaml|yml|toml|sql)$/i.test(name)) return 'code';
  return 'doc';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Appends concise attachment context to the submitted idea while staying within IDEA_MAX. */
export function combineIdeaWithAttachments(idea: string, attachments: PromptAttachment[]): string {
  const base = idea.trim();
  if (!attachments.length) return base;
  const lines = attachments.map((a) => {
    const clean = a.excerpt?.trim() && !isBinaryTextExcerpt(a.excerpt) ? a.excerpt.trim().replace(/\s+/g, ' ').slice(0, 180) : '';
    const snippet = clean ? ` — ${clean}` : '';
    return `- ${a.name} (${a.kind})${snippet}`;
  });
  const block = `\n\nAttached references:\n${lines.join('\n')}`;
  const combined = base + block;
  return [...combined].length <= IDEA_MAX ? combined : [...combined].slice(0, IDEA_MAX).join('');
}

export type UnifiedProjectItem =
  | { kind: 'live'; id: string; name: string; at: number; tone: StageTone; project: LiveProject }
  | { kind: 'link'; id: string; name: string; at: number; tone: StageTone; folder: LinkedFolder };

/** Merges native live projects and linked folders in one newest-first list for both sidebar Recent and Recent projects grid. */
export function mergeRecentProjects(live: LiveProject[], linked: LinkedFolder[]): UnifiedProjectItem[] {
  const items: UnifiedProjectItem[] = [
    ...live.map((p): UnifiedProjectItem => {
      const tones: StageTone[] = STAGE_NAMES.map((_, i) => p.stages[i]?.st ?? 'ring');
      return { kind: 'live', id: p.id, name: p.name, at: p.createdAt, tone: summaryDotTone(tones), project: p };
    }),
    ...linked.map((f): UnifiedProjectItem => ({
      kind: 'link',
      id: f.id,
      name: f.name,
      at: f.updatedAt,
      tone: summaryDotTone(f.stages),
      folder: f,
    })),
  ];
  return items.sort((a, b) => b.at - a.at);
}

export type ProjectStatusFilter = 'all' | 'progress' | 'ready' | 'not_started' | 'linked';

export function matchesProjectFilter(
  item: UnifiedProjectItem,
  query: string,
  domainFilter: CreateDomain | 'all',
  statusFilter: ProjectStatusFilter,
): boolean {
  if (domainFilter !== 'all') {
    if (item.kind !== 'live' || item.project.domain !== domainFilter) return false;
  }
  if (statusFilter !== 'all') {
    if (statusFilter === 'linked') {
      if (item.kind !== 'link') return false;
    } else if (statusFilter === 'ready') {
      const tones = item.kind === 'live' ? STAGE_NAMES.map((_, i) => item.project.stages[i]?.st ?? 'ring') : item.folder.stages;
      if (!tones.every((t) => t === 'ok')) return false;
    } else if (statusFilter === 'progress') {
      if (item.tone !== 'half' && item.tone !== 'warn' && item.tone !== 'bad') return false;
    } else if (statusFilter === 'not_started') {
      if (item.tone !== 'ring') return false;
    }
  }
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.kind === 'live') {
    const dom = DOMAINS.find((d) => d.id === item.project.domain)?.name ?? '';
    const hay = `${item.name} ${item.project.idea} ${dom} ${item.tone}`.toLowerCase();
    return hay.includes(q);
  }
  const hay = `${item.name} ${item.folder.path} ${item.folder.git} linked ${item.folder.currentStage} ${item.tone}`.toLowerCase();
  return hay.includes(q);
}

/** Matches a Demo project against the Home search query, domain filter, and status filter. */
export function matchesDemoFilter(
  demo: SampleIntakeProject,
  query: string,
  domainFilter: CreateDomain | 'all',
  statusFilter: ProjectStatusFilter,
): boolean {
  const tone = summaryDotTone(demo.stages);
  if (domainFilter !== 'all') {
    const dom = DOMAINS.find((d) => d.id === domainFilter);
    const domainHay = `${demo.name} ${demo.idea} ${demo.now} ${demo.at}`.toLowerCase();
    const keywords: Record<CreateDomain, string[]> = {
      dashboard: ['dashboard', 'kpi', 'report', 'metric', 'board', 'analytics'],
      engineering: ['engineering', 'yard', 'permit', 'inspection', 'vessel', 'plant', 'marine', 'design', 'maintenance'],
      control: ['control', 'schedule', 'tracking', 'dispatch', 'project', 'milestone', 'site', 'operations'],
      finance: ['finance', 'stock', 'invoice', 'cost', 'budget', 'order', 'inventory', 'billing', 'pay'],
    };
    const tokens = [dom?.name.toLowerCase() ?? '', ...(keywords[domainFilter] ?? [])].filter(Boolean);
    if (!tokens.some((kw) => domainHay.includes(kw))) return false;
  }
  if (statusFilter !== 'all') {
    if (statusFilter === 'linked') return false;
    if (statusFilter === 'ready') {
      if (!demo.stages.every((t) => t === 'ok')) return false;
    } else if (statusFilter === 'progress') {
      if (tone !== 'half' && tone !== 'warn' && tone !== 'bad') return false;
    } else if (statusFilter === 'not_started') {
      if (tone !== 'ring') return false;
    }
  }
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const statusWord = demo.stages.every((t) => t === 'ok') ? 'ready' : tone === 'ring' ? 'not started' : 'in progress';
  const hay = `${demo.name} ${demo.idea} ${demo.now} ${demo.at} demo ${statusWord} ${tone}`.toLowerCase();
  return hay.includes(q);
}
