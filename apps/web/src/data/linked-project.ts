// S59 Linked project (board docs/design/spekin-canvas/boards-linked.mjs, approved 12 Dec 2026): one folder
// linked in place, read through the Rust link API in live mode, or from the shared sample (LINKED in
// docs/design/spekin-canvas/sample/parts/linked.mjs) in sample mode. The screen only draws this view model.
import type {
  FileContentView,
  GitAction,
  LinkDetail,
  LinkSummary,
  OutgoingCommit,
  StageTone,
} from "@spekin/contracts";
import {
  checkLinkLive,
  commitLink,
  createLink,
  fetchLink,
  fetchLinkContent,
  fetchLinkOutgoing,
  fetchLinkReleases,
  fetchLinkSummary,
  pushLink,
  relinkLink,
  setLinkOverride,
  unlinkLink,
  updateLink,
} from "./api";
import {
  LINKED_STAGES,
  liveLinks,
  stageTones,
  type LinkedFolders,
} from "./links";
import { liveProjects, type LiveProjects } from "./live";
import { dataMode, sampleData } from "./source";

export const STAGE_LABELS: Record<string, string> = {
  planning: "Planning",
  spec: "Specification",
  design: "Design",
  frontend: "Frontend",
  backend: "Backend",
  integration: "Integration",
  testing: "Testing",
  deploy: "Deployment",
};

export interface LinkedRelease {
  tag: string;
  commit: string;
  /** UTC milliseconds. */
  date: number;
  notes: string;
}

export interface LinkedProjectView {
  id: string;
  name: string;
  path: string;
  present: boolean;
  currentStage: string;
  /** Null when the folder is not a git repository (or is gone). */
  git: {
    branch: string;
    upstream: string;
    ahead: number;
    dirty: number;
  } | null;
  stages: { id: string; name: string; files: string[]; summary: string }[];
  tasks: { path: string; items: { text: string; done: boolean }[] }[];
  site: {
    status: string;
    overridden: boolean;
    responseMs: number;
    url: string;
    checked: number;
  };
  lastPush: number | null;
  releases: LinkedRelease[];
}

/** One entry of the Projects rail's Recent list. */
export interface RailItem {
  id: string;
  name: string;
  link: boolean;
  tone: StageTone;
  at: number;
}
export interface RailData {
  projects: number;
  recent: RailItem[];
  deleted: number;
}

export interface LinkedProjectSource {
  open(id: string): Promise<LinkedProjectView | null>;
  rail(): Promise<RailData>;
  content(id: string, path: string): Promise<FileContentView>;
  outgoing(id: string): Promise<OutgoingCommit[]>;
  check(id: string): Promise<void>;
  override(id: string, status: string | null): Promise<void>;
  commit(id: string, message: string): Promise<GitAction>;
  push(id: string, branch: string, ahead: number): Promise<GitAction>;
  refresh(path: string): Promise<void>;
  relink(id: string, path: string): Promise<void>;
  unlink(id: string): Promise<void>;
  writeSummary(
    view: LinkedProjectView,
    stage: string,
    text: string,
  ): Promise<void>;
}

/** The eight dots: as on the card (earlier stages ready, current in progress); a gone folder shows none ready. */
export const viewTones = (v: LinkedProjectView): StageTone[] =>
  v.present
    ? stageTones(v.currentStage, v.site.status === "up")
    : LINKED_STAGES.map(() => "ring" as StageTone);

/** Recent: your projects by when they were made, links by when they last changed, newest first, five at most. */
export function railOrder(items: RailItem[]): RailItem[] {
  return [...items].sort((a, b) => b.at - a.at).slice(0, 5);
}
const linkTone = (stages: StageTone[]): StageTone =>
  stages.find((t) => t !== "ok") ?? "ok";

function fromDetail(
  detail: LinkDetail,
  summary: LinkSummary | null,
  releases: LinkedRelease[],
): LinkedProjectView {
  const { entry, git } = detail;
  const link = entry.link;
  const checked = Date.parse(link.hosting.last_checked);
  return {
    id: link.id,
    name: link.name,
    path: link.path,
    present: entry.present,
    currentStage: summary?.current_stage || link.current_stage || "planning",
    git:
      git && git.is_repo
        ? {
            branch: git.branch || "detached",
            upstream: git.upstream,
            ahead: Number(git.ahead),
            dirty: git.files.length,
          }
        : null,
    stages: LINKED_STAGES.map((id) => {
      const s = link.stages.find((x) => x.stage === id);
      return {
        id,
        name: STAGE_LABELS[id] ?? id,
        files: s?.files ?? [],
        summary: s?.summary ?? "",
      };
    }),
    tasks: link.tasks.map((t) => ({
      path: t.path,
      items: t.items.map((i) => ({ text: i.text, done: i.done })),
    })),
    site: {
      status: summary?.site.status || link.hosting.status || "not_set",
      overridden: summary?.site.overridden ?? false,
      responseMs: Number(link.hosting.response_ms ?? 0),
      url: summary?.site_url || link.hosting.url,
      checked: Number.isNaN(checked) ? 0 : checked,
    },
    lastPush:
      summary?.last_push === null || summary?.last_push === undefined
        ? null
        : Number(summary.last_push) * 1000,
    releases,
  };
}

export function liveLinkedProject(
  projects: LiveProjects = liveProjects,
  links: LinkedFolders = liveLinks,
): LinkedProjectSource {
  return {
    async open(id) {
      const detail = await fetchLink(id);
      if (!detail) return null;
      const summary = await fetchLinkSummary(id).catch(() => null);
      const releases = detail.entry.present
        ? (
            await fetchLinkReleases(id).catch(() => ({ releases: [] }))
          ).releases.map((r) => ({
            tag: r.tag,
            commit: r.commit.slice(0, 7),
            date: Number(r.date) * 1000,
            notes: r.notes,
          }))
        : [];
      return fromDetail(detail, summary, releases);
    },
    async rail() {
      const [list, folders] = await Promise.all([
        projects.list().catch(() => ({ live: [], deleted: [] })),
        links.list().catch(() => []),
      ]);
      return {
        projects: list.live.length,
        deleted: list.deleted.length,
        recent: railOrder([
          ...list.live.map((p) => ({
            id: p.id,
            name: p.name,
            link: false,
            tone: "ring" as StageTone,
            at: p.createdAt,
          })),
          ...folders.map((f) => ({
            id: f.id,
            name: f.name,
            link: true,
            tone: linkTone(f.stages),
            at: f.updatedAt,
          })),
        ]),
      };
    },
    content: (id, path) => fetchLinkContent(id, path),
    outgoing: async (id) => (await fetchLinkOutgoing(id)).commits,
    check: async (id) => void (await checkLinkLive(id)),
    override: async (id, status) => void (await setLinkOverride(id, status)),
    commit: (id, message) => commitLink(id, message),
    push: (id, branch, ahead) => pushLink(id, branch, ahead),
    refresh: async (path) => void (await createLink({ path })),
    relink: async (id, path) => void (await relinkLink(id, path)),
    unlink: async (id) => void (await unlinkLink(id)),
    async writeSummary(view, stage, text) {
      const detail = await fetchLink(view.id);
      if (!detail) return;
      const stages = detail.entry.link.stages.map((s) =>
        s.stage === stage ? { ...s, summary: text } : s,
      );
      if (!stages.some((s) => s.stage === stage))
        stages.push({ stage, summary: text, files: [] });
      await updateLink(view.id, { stages });
    },
  };
}

/** Sample mode: the shared sample, kept in memory (nothing is written anywhere). */
export function sampleLinkedProject(): LinkedProjectSource {
  const S = sampleData.LINKED;
  const words: Record<string, Record<string, string>> = {};
  const view = (id: string): LinkedProjectView | null => {
    const l = S.links.find((x) => x.id === id);
    if (!l) return null;
    return {
      id: l.id,
      name: l.name,
      path: l.path,
      present: l.present,
      currentStage: l.current_stage,
      git: l.git
        ? {
            branch: l.git.branch,
            upstream: l.git.upstream,
            ahead: l.git.ahead,
            dirty: l.git.files.length,
          }
        : null,
      stages: LINKED_STAGES.map((s) => ({
        id: s,
        name: STAGE_LABELS[s] ?? s,
        files: l.stages[s] ?? [],
        summary: words[id]?.[s] ?? l.summaries[s] ?? "",
      })),
      tasks: l.tasks,
      site: {
        status: l.site.status,
        overridden: l.site.overridden,
        responseMs: l.site.response_ms,
        url: l.site.url,
        checked: l.site.checked * 1000,
      },
      lastPush: l.last_push === null ? null : l.last_push * 1000,
      releases: l.releases.map((r) => ({
        tag: r.tag,
        commit: r.commit,
        date: r.date * 1000,
        notes: r.notes,
      })),
    };
  };
  const ok: GitAction = { ok: true, code: 0, output: "" };
  return {
    open: async (id) => view(id),
    async rail() {
      return {
        projects: S.projects.length,
        deleted: 0,
        recent: railOrder([
          ...S.projects.map((p) => ({
            id: p.id,
            name: p.name,
            link: false,
            tone: "ring" as StageTone,
            at: p.createdAt,
          })),
          ...S.links.map((l) => {
            const v = view(l.id)!;
            return {
              id: l.id,
              name: l.name,
              link: true,
              tone: linkTone(
                stageTones(v.currentStage, v.site.status === "up"),
              ),
              at: l.updated_at * 1000,
            };
          }),
        ]),
      };
    },
    async content(id, path) {
      const text = S.links.find((l) => l.id === id)?.contents[path];
      return { path, content: text ?? "", truncated: false, binary: false };
    },
    outgoing: async (id) => S.links.find((l) => l.id === id)?.outgoing ?? [],
    check: async () => undefined,
    override: async () => undefined,
    commit: async () => ok,
    push: async () => ok,
    refresh: async () => undefined,
    relink: async () => undefined,
    unlink: async () => undefined,
    async writeSummary(v, stage, text) {
      (words[v.id] ??= {})[stage] = text;
    },
  };
}

export const linkedProjectSource = (): LinkedProjectSource =>
  dataMode() === "api" ? liveLinkedProject() : sampleLinkedProject();
