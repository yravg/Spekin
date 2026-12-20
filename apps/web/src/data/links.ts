// Link an existing folder in place (owner rule 11 Dec 2026; panel approved 12 Dec, wireframe
// docs/design/wireframes/link-existing-folder.html). The Rust server reads, sorts and records the
// folder (`crates/spekin-server/src/linked.rs`); this only asks it and names the outcome the panel shows.
// A plain folder without git may be linked (owner, 12 Dec): Releases, Commit and Push stay off for it.
import type { FolderPick, FolderPicker, LinkDetail, LinkedEntry, LinkSummary, NameCandidate, StageTone } from '@spekin/contracts';
import { ApiError, createLink, fetchFolderPicker, fetchLinkGit, fetchLinks, fetchLinkSummary, pickFolder, relinkLink, suggestFolderName, unlinkLink } from './api';

/** The eight stages in canonical order (spekin-core LINKED_STAGE_ORDER). */
export const LINKED_STAGES = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'] as const;

/** Optional per-project screen capture or canvas preview resolved for Home project cards. */
export interface ProjectCapture {
  mode: 'image' | 'iframe-preview';
  src: string;
  path: string;
}

const CAPTURE_IMG_RE = /\.(png|jpe?g|webp|svg|gif)$/i;
const CAPTURE_HTML_RE = /\.(dc\.html|html|htm)$/i;
const CAPTURE_PRIORITY_RE = /(screen|capture|thumb|preview|home|board|hero|before|after)/i;

const encodeRelPath = (relPath: string) => relPath.split('/').map(encodeURIComponent).join('/');

/** Pick the best screen capture image (or fallback HTML board) from a linked folder's stage files. */
export function pickProjectCapture(
  linkId: string,
  stages: readonly { id?: string; stage?: string; files: readonly string[] }[],
): ProjectCapture | null {
  const isDesign = (s: { id?: string; stage?: string }) => (s.id ?? s.stage) === 'design';
  const designStage = stages.find(isDesign);
  const orderedFiles = [
    ...(designStage?.files ?? []),
    ...stages.filter((s) => !isDesign(s)).flatMap((s) => s.files),
  ];
  const images = orderedFiles.filter((f) => CAPTURE_IMG_RE.test(f));
  const bestImg = images.find((f) => CAPTURE_PRIORITY_RE.test(f)) ?? images[0];
  if (bestImg) {
    return {
      mode: 'image',
      path: bestImg,
      src: '/api/links/' + encodeURIComponent(linkId) + '/raw/' + encodeRelPath(bestImg),
    };
  }
  const designBoards = (designStage?.files ?? []).filter((f) => CAPTURE_HTML_RE.test(f));
  const bestBoard = designBoards.find((f) => f.toLowerCase().endsWith('.dc.html')) ?? designBoards[0];
  if (bestBoard) {
    return {
      mode: 'iframe-preview',
      path: bestBoard,
      src: '/api/links/' + encodeURIComponent(linkId) + '/raw/' + encodeRelPath(bestBoard),
    };
  }
  return null;
}

/** One card in the Linked folders strip. */
export interface LinkedFolder {
  id: string;
  name: string;
  path: string;
  /** False when the folder is no longer at its path. */
  present: boolean;
  /** "main · 0 uncommitted", "No git", or "" while unknown or when the folder is gone. */
  git: string;
  /** The project's stage (the summary's `current_stage`), one of LINKED_STAGES. */
  currentStage: string;
  /** One tone per stage, the same dots a project card draws: before the current stage ready, the current one in progress. */
  stages: StageTone[];
  /** UTC milliseconds the record last changed. */
  updatedAt: number;
  /** UTC milliseconds of the newest commit on the upstream branch (the summary's last push); null when unknown. */
  lastPush: number | null;
  /** Optional real per-project screen capture or board preview when present in the folder. */
  capture?: ProjectCapture | null;
}

/** The dots for a project in this stage: earlier stages ready, this one in progress, later ones not started.
 *  Deployed with its site up counts the last stage ready too. */
export function stageTones(currentStage: string, siteUp = false): StageTone[] {
  const at = Math.max(0, LINKED_STAGES.indexOf(currentStage as (typeof LINKED_STAGES)[number]));
  return LINKED_STAGES.map((_, i) => (i < at || (i === at && siteUp && currentStage === 'deploy') ? 'ok' : i === at ? 'half' : 'ring'));
}

/** What the dialog shows after Link: the wireframe's states 5 to 9, or a failure it did not draw. */
export type LinkOutcome =
  | { at: 'linked'; folder: LinkedFolder; files: number; taskLists: number; hosting: string; isRepo: boolean }
  | { at: 'notfound'; path: string }
  | { at: 'taken'; id: string; existing: string }
  | { at: 'nodata' }
  | { at: 'failed'; detail: string };

/** The folder dialog on the computer that runs Spekin: available or why not. */
export type PickerState = { available: true } | { available: false; reason: string };

export interface LinkedFolders {
  list(): Promise<LinkedFolder[]>;
  link(path: string, name: string): Promise<LinkOutcome>;
  /** Names to offer for the folder at this path, best first; [] when the path is not a folder. */
  suggest(path: string): Promise<NameCandidate[]>;
  picker(): Promise<PickerState>;
  /** Opens the folder dialog; the chosen path, or null when it was closed. */
  pick(): Promise<string | null>;
  /** Removes the link record without touching files on disk. */
  unlink?(id: string): Promise<void>;
  /** Updates a linked folder's path in place (manual Relink, never auto-searches). */
  relink?(id: string, path: string): Promise<void>;
}

export interface LinkBackends {
  list: typeof fetchLinks;
  create: typeof createLink;
  git: typeof fetchLinkGit;
  summary: typeof fetchLinkSummary;
  suggest: typeof suggestFolderName;
  picker: typeof fetchFolderPicker;
  pick: typeof pickFolder;
  unlink?: typeof unlinkLink;
  relink?: typeof relinkLink;
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The folder's last path segment: the name a link takes when none is typed. */
export function folderName(path: string): string {
  const parts = path.trim().replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

export function gitLine(git: { is_repo: boolean; branch: string; files: unknown[] } | null): string {
  if (!git || !git.is_repo) return 'No git';
  return (git.branch || 'detached') + ' · ' + git.files.length + ' uncommitted';
}

function card(entry: LinkedEntry, git: string, summary: LinkSummary | null = null): LinkedFolder {
  const currentStage = summary?.current_stage || entry.link.current_stage || 'planning';
  const push = summary?.last_push;
  const capture = entry.present ? pickProjectCapture(entry.link.id, entry.link.stages ?? []) : null;
  return {
    id: entry.link.id,
    name: entry.link.name,
    path: entry.link.path,
    present: entry.present,
    git,
    currentStage,
    stages: stageTones(currentStage, summary?.site.status === 'up'),
    updatedAt: Number(entry.link.updated_at) * 1000,
    lastPush: push === null || push === undefined ? null : Number(push) * 1000,
    ...(capture ? { capture } : {}),
  };
}

function outcome(detail: LinkDetail): LinkOutcome {
  const { entry, git } = detail;
  const isRepo = Boolean(git?.is_repo);
  return {
    at: 'linked',
    folder: card(entry, gitLine(git)),
    files: entry.link.stages.reduce((n, s) => n + s.files.length, 0),
    taskLists: entry.link.tasks.length,
    hosting: entry.link.hosting.provider || 'not set',
    isRepo,
  };
}

/** The server's refusal, named the way the panel draws it. */
export function refusal(error: unknown, path: string): LinkOutcome {
  if (error instanceof ApiError) {
    if (error.code === 'folder_not_found') return { at: 'notfound', path };
    if (error.code === 'links_unavailable') return { at: 'nodata' };
    if (error.code === 'link_id_taken') {
      // "the id `x` already links to `y`"
      const [, id = '', existing = ''] = /`([^`]*)`[^`]*`([^`]*)`/.exec(error.message) ?? [];
      return { at: 'taken', id, existing };
    }
  }
  return { at: 'failed', detail: said(error) };
}

const BACKENDS: LinkBackends = {
  list: fetchLinks,
  create: createLink,
  git: fetchLinkGit,
  summary: fetchLinkSummary,
  suggest: suggestFolderName,
  picker: fetchFolderPicker,
  pick: pickFolder,
  unlink: unlinkLink,
  relink: relinkLink,
};

export function linkedFolders(api: LinkBackends = BACKENDS): LinkedFolders {
  return {
    async list() {
      const entries = await api.list();
      const folders = await Promise.all(
        entries.map(async (entry) => {
          const summary = await api.summary(entry.link.id).catch(() => null);
          if (!entry.present) return card(entry, '', summary);
          try {
            return card(entry, gitLine(await api.git(entry.link.id)), summary);
          } catch {
            return card(entry, '', summary);
          }
        }),
      );
      // Newest first, the same order as Recent (owner, 12 Dec 2026).
      return folders.sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async suggest(path) {
      if (!path.trim()) return [];
      try {
        return (await api.suggest(path.trim())).candidates;
      } catch {
        return [];
      }
    },
    async picker() {
      try {
        const p: FolderPicker = await api.picker();
        return p.available ? { available: true } : { available: false, reason: p.reason };
      } catch (error) {
        return { available: false, reason: said(error) };
      }
    },
    async pick() {
      const p: FolderPick = await api.pick();
      return p.cancelled || !p.path ? null : p.path;
    },
    async link(path, name) {
      const trimmed = path.trim();
      try {
        const req = name.trim() ? { path: trimmed, name: name.trim() } : { path: trimmed };
        return outcome(await api.create(req));
      } catch (error) {
        return refusal(error, trimmed);
      }
    },
    async unlink(id) {
      if (api.unlink) await api.unlink(id);
    },
    async relink(id, path) {
      if (api.relink) await api.relink(id, path.trim());
    },
  };
}

export const liveLinks: LinkedFolders = linkedFolders();
