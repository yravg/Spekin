// Pure helpers for S59 Linked project workspace views (Item 71).
import type { LinkedProjectView } from '../data/linked-project';

export const STAGES_META: readonly [string, string, string][] = [
  ['01', 'planning', 'Planning'],
  ['02', 'spec', 'Specification'],
  ['03', 'design', 'Design'],
  ['04', 'frontend', 'Frontend'],
  ['05', 'backend', 'Backend'],
  ['06', 'integration', 'Integration'],
  ['07', 'testing', 'Testing'],
  ['08', 'deploy', 'Deployment'],
];

const AGENT_DIRS = new Set(['.claude', '.crafts-src', '.worktrees']);

/** Defense-in-depth filter so nested agent worktrees never appear in linked views. */
export function isAgentPath(relPath: string): boolean {
  return relPath.split('/').some((seg) => AGENT_DIRS.has(seg));
}

export function cleanFiles(files: readonly string[]): string[] {
  return files.filter((f) => !isAgentPath(f));
}

export function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function isImageFile(path: string): boolean {
  return /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(path);
}

export function isHtmlPreviewFile(path: string): boolean {
  return /\.(dc\.html|html|htm)$/i.test(path);
}

export function baseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

/** Group relative paths by their parent folder, preserving order. */
export function groupByDir(paths: readonly string[]): [string, string[]][] {
  const map = new Map<string, string[]>();
  for (const p of paths) {
    const idx = p.lastIndexOf('/');
    const dir = idx === -1 ? '(root)' : p.slice(0, idx);
    const list = map.get(dir);
    if (list) list.push(p);
    else map.set(dir, [p]);
  }
  return [...map.entries()];
}

/** Pick the primary PRD / specification markdown file for 02 Specification. */
export function pickPrimarySpecDoc(files: readonly string[]): string | null {
  const mds = files.filter(isMarkdown);
  if (!mds.length) return null;
  const byPriority: ((p: string) => boolean)[] = [
    (p) => /^docs\/prd\.md$/i.test(p),
    (p) => /^prd\.md$/i.test(p),
    (p) => /(^|\/)prd[^/]*\.md$/i.test(p),
    (p) => /(^|\/)spec[^/]*\.md$/i.test(p),
    (p) => /spec/i.test(p),
  ];
  for (const test of byPriority) {
    const hit = mds.find(test);
    if (hit) return hit;
  }
  return mds[0] ?? null;
}

/** Pick the primary planning / roadmap markdown file for 01 Planning. */
export function pickPrimaryPlanDoc(files: readonly string[]): string | null {
  const mds = files.filter(isMarkdown);
  if (!mds.length) return null;
  const byPriority: ((p: string) => boolean)[] = [
    (p) => /^docs\/plan\.md$/i.test(p),
    (p) => /^docs\/roadmap/i.test(p),
    (p) => /plan|roadmap/i.test(p),
    (p) => /^readme\.md$/i.test(p),
    (p) => /^agents\.md$/i.test(p),
  ];
  for (const test of byPriority) {
    const hit = mds.find(test);
    if (hit) return hit;
  }
  return mds[0] ?? null;
}

export interface DesignBuckets {
  boards: string[];
  tokens: string[];
  assets: string[];
  other: string[];
}

/** Classify detected design files into boards/wireframes, tokens/specs, and visual assets. */
export function classifyDesignFiles(files: readonly string[]): DesignBuckets {
  const boards: string[] = [];
  const tokens: string[] = [];
  const assets: string[] = [];
  const other: string[] = [];
  for (const f of files) {
    const lower = f.toLowerCase();
    if (lower.endsWith('.dc.html') || lower.endsWith('.html') || lower.endsWith('.htm')) {
      boards.push(f);
    } else if (lower.includes('token') || lower.includes('design-system') || lower.endsWith('.css') || lower.endsWith('.md')) {
      tokens.push(f);
    } else if (/\.(png|jpe?g|webp|gif|svg|ico)$/i.test(lower)) {
      assets.push(f);
    } else {
      other.push(f);
    }
  }
  return { boards, tokens, assets, other };
}

/** Short status line shown under each stage name in StageBar. */
export function stageShortStatus(v: LinkedProjectView, stageId: string, gone: boolean): string {
  if (gone) return 'Not available';
  if (stageId === 'deploy') {
    const latest = v.releases[0];
    const site = ['up', 'slow', 'down'].includes(v.site.status) ? ' · ' + v.site.status : '';
    return (latest ? latest.tag : 'No release') + site;
  }
  const stage = v.stages.find((s) => s.id === stageId);
  const n = stage ? cleanFiles(stage.files).length : 0;
  return n === 0 ? 'No files' : n === 1 ? '1 file' : n + ' files';
}

export function stageNumber(stageId: string): string {
  return STAGES_META.find(([, id]) => id === stageId)?.[0] ?? '01';
}

export function plural(n: number, one: string, many = one + 's'): string {
  return n + ' ' + (n === 1 ? one : many);
}

export interface FolderNode {
  name: string;
  /** Relative folder path from project root ("" for root). */
  path: string;
  dirs: FolderNode[];
  /** Direct file paths (full relative paths) inside this folder. */
  files: string[];
  /** Recursive file count inside this folder and all descendants. */
  totalFiles: number;
}

/** Build a sorted collapsible subfolder tree from relative file paths (Clausarium cl-fz style). */
export function buildFolderTree(paths: readonly string[], rootName = '/'): FolderNode {
  const root: FolderNode = { name: rootName, path: '', dirs: [], files: [], totalFiles: 0 };
  const dirMap = new Map<string, FolderNode>([['', root]]);

  const ensureDir = (dirPath: string): FolderNode => {
    const existing = dirMap.get(dirPath);
    if (existing) return existing;
    const idx = dirPath.lastIndexOf('/');
    const parentPath = idx === -1 ? '' : dirPath.slice(0, idx);
    const name = idx === -1 ? dirPath : dirPath.slice(idx + 1);
    const parent = ensureDir(parentPath);
    const node: FolderNode = { name, path: dirPath, dirs: [], files: [], totalFiles: 0 };
    parent.dirs.push(node);
    dirMap.set(dirPath, node);
    return node;
  };

  for (const rel of paths) {
    const idx = rel.lastIndexOf('/');
    const dirPath = idx === -1 ? '' : rel.slice(0, idx);
    ensureDir(dirPath).files.push(rel);
  }

  const finalize = (node: FolderNode): number => {
    node.dirs.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.localeCompare(b));
    let total = node.files.length;
    for (const child of node.dirs) total += finalize(child);
    node.totalFiles = total;
    return total;
  };
  finalize(root);
  return root;
}

/** Collect every folder path in a FolderNode tree (excluding root when includeRoot is false). */
export function collectFolderPaths(node: FolderNode, includeRoot = true): string[] {
  const out: string[] = includeRoot ? [node.path] : [];
  for (const child of node.dirs) {
    out.push(...collectFolderPaths(child, true));
  }
  return out;
}

export function findFolderNode(root: FolderNode, targetPath: string): FolderNode {
  if (!targetPath || root.path === targetPath) return root;
  for (const child of root.dirs) {
    if (child.path === targetPath) return child;
    if (targetPath.startsWith(child.path + '/')) return findFolderNode(child, targetPath);
  }
  return root;
}

