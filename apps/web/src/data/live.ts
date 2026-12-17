// Real projects in live mode (card OD-A2, ADR 0009). The engine owns a project (its id, name and
// files); the Rust server keeps Spekin's eight stages, state and ledger for the same id, and
// deletion (the engine's own delete is permanent). This joins the two. Sample mode never calls it.
import type { CheckProjectRequest, InitProjectRequest, LiveProjectView, ProjectDomain, ProjectDraft, Stage, UsageSnapshot } from '@spekin/contracts';
import { checkProject, deleteProject, fetchLiveProjects, fetchUsage, initProject, restoreProject } from './api';
import { odClient, type OdProject, type OdProjectClient } from './od';

import type { ProjectCapture } from './links';

/** One project as the screens read it. */
export interface LiveProject {
  id: string;
  /** The engine's name for it. */
  name: string;
  idea: string;
  domain: ProjectDomain | null;
  /** Milliseconds. */
  createdAt: number;
  /** Empty until the server keeps stages for it: nothing has started. */
  stages: Stage[];
  /** Whole days left to restore a deleted project; 0 otherwise. */
  daysLeft: number;
  /** Optional linked folder id (`/api/links/{linkId}`) attached to this own project (S60). */
  linkId?: string | null;
  /** Optional real per-project screen capture or preview thumbnail. */
  capture?: ProjectCapture | null;
  /** True when Spekin already keeps a stage record for this engine project. */
  tracked: boolean;
}

export interface LiveList {
  live: LiveProject[];
  deleted: LiveProject[];
}

export type LiveOpened =
  | { state: 'ready'; project: LiveProject; usage: UsageSnapshot | null }
  | { state: 'deleted'; project: LiveProject }
  | { state: 'missing' };

export interface LiveBackends {
  engine: OdProjectClient;
  server: {
    list(): Promise<LiveProjectView[]>;
    check(req: CheckProjectRequest): Promise<ProjectDraft>;
    init(id: string, req: InitProjectRequest): Promise<LiveProjectView>;
    delete(id: string): Promise<unknown>;
    restore(id: string): Promise<unknown>;
    usage(id: string): Promise<UsageSnapshot | null>;
  };
  newId?: () => string;
}

export interface UploadedAttachmentInput {
  name: string;
  kind: string;
  mime?: string;
  base64?: string;
  text?: string;
}

export interface LiveProjects {
  /** The engine's projects, newest first. */
  list(): Promise<LiveList>;
  /** Check, create in the engine, then save the stages. Resolves the new project's id. */
  create(domain: ProjectDomain, idea: string): Promise<string>;
  /** Upload attached images to /references and docs/code/PDFs to engine project files. */
  uploadAttachments?(projectId: string, files: UploadedAttachmentInput[]): Promise<void>;
  open(id: string): Promise<LiveOpened>;
  remove(project: Pick<LiveProject, 'id' | 'name'>): Promise<void>;
  restore(id: string): Promise<void>;
  /** Rename (audit F-15): 1 to 80 characters, trimmed. */
  rename(id: string, name: string): Promise<void>;
  /** Duplicate an existing project into a new project with the same domain and idea. */
  duplicate?(project: Pick<LiveProject, 'id' | 'name' | 'idea' | 'domain'>, name?: string): Promise<string>;
}

export const NAME_MAX = 80;
/** Why a new name cannot be used, or null when it can. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return 'A project needs a name.';
  if ([...n].length > NAME_MAX) return 'A name has at most ' + NAME_MAX + ' characters.';
  return null;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function join(p: OdProject, view: LiveProjectView | undefined): LiveProject {
  return {
    id: p.id,
    name: p.name,
    idea: view?.record.idea || p.pendingPrompt || '',
    domain: view?.record.domain ?? null,
    createdAt: p.createdAt,
    stages: view?.record.stages ?? [],
    daysLeft: view?.days_left ?? 0,
    linkId: view?.record.link_id ?? null,
    tracked: view !== undefined,
  };
}

export function createLiveProjects({ engine, server, newId = () => crypto.randomUUID() }: LiveBackends): LiveProjects {
  /** What Spekin is told about a project the engine already has. The stored record wins. */
  const adopt = (p: Pick<OdProject, 'id' | 'name' | 'pendingPrompt'>) =>
    server.init(p.id, { name: p.name, ...(p.pendingPrompt ? { idea: p.pendingPrompt } : {}) });

  return {
    async list() {
      const [projects, views] = await Promise.all([engine.projects(), server.list()]);
      const kept = new Map(views.map((v) => [v.record.id, v]));
      const list: LiveList = { live: [], deleted: [] };
      for (const p of [...projects].sort((a, b) => b.createdAt - a.createdAt)) {
        const view = kept.get(p.id);
        (view?.deleted ? list.deleted : list.live).push(join(p, view));
      }
      return list;
    },
    async create(domain, idea) {
      const draft = await server.check({ domain, idea });
      const created = await engine.createProject({ id: newId(), name: draft.name, pendingPrompt: draft.idea });
      try {
        await server.init(created.id, { name: draft.name, domain, idea: draft.idea });
      } catch (error) {
        throw new Error('The engine created "' + created.name + '", but its stages were not saved: ' + message(error) + '. Open it from the list to try again.');
      }
      return created.id;
    },
    async uploadAttachments(projectId, files) {
      const pid = encodeURIComponent(projectId);
      for (const file of files) {
        if (file.kind === 'image' && file.base64) {
          await fetch(`/api/projects/${pid}/references`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ name: file.name, data_base64: file.base64 }),
          }).catch(() => undefined);
        } else if (file.text !== undefined || file.base64 !== undefined) {
          const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
          await fetch(`/od/api/projects/${pid}/files`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              path: `attachments/${safeName}`,
              content: file.text ?? file.base64 ?? '',
            }),
          }).catch(() => undefined);
        }
      }
    },
    async open(id) {
      const found = await engine.project(id);
      if (!found) return { state: 'missing' };
      const view = await adopt(found);
      const project = join(found, view);
      if (view.deleted) return { state: 'deleted', project };
      return { state: 'ready', project, usage: await server.usage(id) };
    },
    async remove(project) {
      // A project Spekin has not seen yet needs its record before it can be marked deleted.
      await adopt(project);
      await server.delete(project.id);
    },
    async restore(id) {
      await server.restore(id);
    },
    async rename(id, name) {
      const problem = nameProblem(name);
      if (problem) throw new Error(problem);
      await engine.renameProject(id, name.trim());
    },
    async duplicate(project, customName) {
      const suffix = ' (copy)';
      const base = project.name.trim() || 'Untitled project';
      const fallback = [...(base + suffix)].length <= NAME_MAX ? base + suffix : [...base].slice(0, NAME_MAX - suffix.length).join('').trimEnd() + suffix;
      const copyName = (customName ?? fallback).trim();
      const problem = nameProblem(copyName);
      if (problem) throw new Error(problem);
      const created = await engine.createProject({ id: newId(), name: copyName, pendingPrompt: project.idea });
      try {
        await server.init(created.id, {
          name: copyName,
          ...(project.domain ? { domain: project.domain } : {}),
          ...(project.idea.trim() ? { idea: project.idea.trim() } : {}),
        });
      } catch (error) {
        throw new Error('The engine created "' + created.name + '", but its stages were not saved: ' + message(error) + '. Open it from the list to try again.');
      }
      return created.id;
    },
  };
}

export const liveProjects: LiveProjects = createLiveProjects({
  engine: odClient,
  server: {
    list: () => fetchLiveProjects(),
    check: (req) => checkProject(req),
    init: (id, req) => initProject(id, req),
    delete: (id) => deleteProject(id),
    restore: (id) => restoreProject(id),
    usage: (id) => fetchUsage(id),
  },
});
