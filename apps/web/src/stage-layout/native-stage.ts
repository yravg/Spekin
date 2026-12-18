// Item 91: the native live project's files and tasks in the one shape. Until the project is linked to a
// folder (S60 Link) the Files tab shows the engine files of the project; after it, the folder.
import { useEffect, useMemo, useState } from 'react';
import { odRunClient } from '../data/od-run';
import { fetchContracts, fetchInterview, fetchPlanning, setProjectLink, unlinkLink } from '../data/api';
import type { AcceptedArtifact, ContractsResponse, InterviewState } from '@spekin/contracts';
import { liveLinkedProject, STAGE_LABELS } from '../data/linked-project';
import { branchLabel, STAGE_ORDER, type StageReader, type StageSourceInfo, type StageView } from './stage-data';

/** Which stage an engine file belongs to: planning drafts, the spec, design pages, the rest is code. */
export function engineFileStage(name: string): string {
  const base = name.split('/').pop() ?? name;
  if (base === 'spec.md' || base === 'PRD.md') return 'spec';
  if (/\.(md|txt|json)$/i.test(base)) return 'planning';
  if (/\.(html?|png|jpe?g|svg|webp|css)$/i.test(base)) return 'design';
  if (/\.(test|spec)\.[jt]sx?$/i.test(base)) return 'testing';
  return 'frontend';
}

export function engineStageView(id: string, name: string, files: string[]): StageView {
  return {
    id,
    name,
    path: '',
    present: true,
    currentStage: 'planning',
    git: null,
    stages: STAGE_ORDER.map((sid) => ({ id: sid, name: STAGE_LABELS[sid] ?? sid, files: files.filter((f) => engineFileStage(f) === sid), summary: '' })),
    tasks: [],
    site: { status: 'unknown', overridden: false, responseMs: 0, url: '', checked: 0 },
    lastPush: null,
    releases: [],
  };
}

/** Count distinct requirement headings (`## R-01: ...`) in a specification markdown document. */
export function countSpecRequirements(markdown: string | null | undefined): number {
  if (!markdown) return 0;
  return new Set(markdown.match(/^#{2,4}\s+R-\d+\b/gm)?.map((m) => m.replace(/^#+\s+/, ''))).size;
}

/** Merge project-stored PRD and Specification documents from the interview/revisions store into a native StageView. */
export function mergeNativeProjectDocs(
  view: StageView,
  interview: InterviewState | null,
  acceptedSpec: AcceptedArtifact | null,
): { view: StageView; storedDocs: Record<string, string> } {
  const storedDocs: Record<string, string> = {};
  if (interview?.prd?.markdown) {
    storedDocs['planning/prd.md'] = interview.prd.markdown;
  }
  const specContent = acceptedSpec?.content ?? interview?.spec_draft_markdown ?? null;
  if (specContent) {
    storedDocs['spec.md'] = specContent;
  }

  const reqCount = countSpecRequirements(specContent);
  const prdRev = interview?.accepted_revision ?? interview?.prd?.revision ?? 1;

  const stages = view.stages.map((s) => {
    let files = s.files;
    let summary = s.summary;
    if (s.id === 'planning') {
      if (storedDocs['planning/prd.md'] && !files.includes('planning/prd.md')) {
        files = ['planning/prd.md', ...files];
      }
      if (!summary && interview) {
        if (interview.phase === 'accepted') {
          const decided = interview.prd?.decided_count ?? interview.answers.filter((a) => !a.skipped).length;
          const open = interview.prd?.open_count ?? interview.answers.filter((a) => a.skipped).length;
          summary = `PRD r${prdRev} accepted (${decided} decided, ${open} open).`;
        } else if (interview.phase === 'prd_draft' && interview.prd) {
          summary = `PRD r${interview.prd.revision} draft ready for review.`;
        } else if (interview.phase === 'asking') {
          summary = `PRD interview in progress (${interview.answers.length} of 12 answered).`;
        }
      }
    } else if (s.id === 'spec') {
      if (storedDocs['spec.md'] && !files.includes('spec.md')) {
        files = ['spec.md', ...files];
      }
      if (!summary) {
        if (acceptedSpec) {
          summary = `Specification r${acceptedSpec.n} accepted${reqCount ? ` (${reqCount} ${reqCount === 1 ? 'requirement' : 'requirements'})` : ''}.`;
        } else if (interview?.spec_draft_markdown) {
          summary = `Spec draft from PRD r${prdRev} waiting for review and accept${reqCount ? ` (${reqCount} ${reqCount === 1 ? 'requirement' : 'requirements'})` : ''}.`;
        }
      }
    }
    return files === s.files && summary === s.summary ? s : { ...s, files, summary };
  });

  return { view: { ...view, stages }, storedDocs };
}

/** F719 for a native project: its ledger tickets, as the contracts the accepted spec made of them. */
export function ledgerTasks(data: ContractsResponse | null): StageView['tasks'] {
  if (!data || !data.contracts.length) return [];
  const met = new Set(data.matrix.filter((m) => m.status === 'met').map((m) => m.contract + '::' + m.check));
  return [
    {
      path: 'Ledger tickets',
      items: data.contracts.map((c) => ({ text: c.id + ' ' + c.title, done: c.checks.length > 0 && c.checks.every((k) => met.has(c.id + '::' + k.name)) })),
    },
  ];
}

export function useNativeStageData(
  projectId: string,
  projectName: string,
  linkId: string | null | undefined,
  onLink: () => void,
  /** After Unlink: the shell reads the project again. */
  onUnlinked: () => void = () => undefined,
): {
  view: StageView | null;
  reader: StageReader;
  source: StageSourceInfo;
  refresh: () => void;
  interview: InterviewState | null;
  acceptedSpec: AcceptedArtifact | null;
} {
  const [view, setView] = useState<StageView | null>(null);
  const [storedDocs, setStoredDocs] = useState<Record<string, string>>({});
  const [interview, setInterview] = useState<InterviewState | null>(null);
  const [acceptedSpec, setAcceptedSpec] = useState<AcceptedArtifact | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const linked = useMemo(() => (linkId ? liveLinkedProject() : null), [linkId]);
  useEffect(() => {
    let live = true;
    const tickets = Promise.resolve()
      .then(() => fetchContracts(projectId))
      .then(ledgerTasks, () => [] as StageView['tasks']);
    const ivReq = Promise.resolve()
      .then(() => fetchInterview(projectId))
      .catch(() => null);
    const planReq = Promise.resolve()
      .then(() => fetchPlanning(projectId))
      .then((pv) => pv.accepted.find((a) => a.artifact === 'spec') ?? null)
      .catch(() => null);
    const base: Promise<StageView> =
      linkId && linked
        ? linked.open(linkId).then(
            (v) => v ?? engineStageView(projectId, projectName, []),
            () => engineStageView(projectId, projectName, []),
          )
        : Promise.resolve()
            .then(() => odRunClient.files(projectId))
            .then(
              (files) => engineStageView(projectId, projectName, files.filter((f) => f.type !== 'dir').map((f) => f.name)),
              () => engineStageView(projectId, projectName, []),
            );
    void Promise.all([base, tickets, ivReq, planReq]).then(([v, t, iv, spec]) => {
      if (!live) return;
      const merged = mergeNativeProjectDocs({ ...v, tasks: [...v.tasks, ...t] }, iv, spec);
      setInterview(iv);
      setAcceptedSpec(spec);
      setStoredDocs(merged.storedDocs);
      setView(merged.view);
    });
    return () => {
      live = false;
    };
  }, [projectId, projectName, linkId, linked, tick]);
  const reader: StageReader = useMemo(
    () => ({
      async content(id, path) {
        if (linked) {
          try {
            return await linked.content(id, path);
          } catch (err) {
            if (storedDocs[path] !== undefined) {
              return { path, content: storedDocs[path], truncated: false, binary: false };
            }
            throw err;
          }
        }
        if (storedDocs[path] !== undefined) {
          return { path, content: storedDocs[path], truncated: false, binary: false };
        }
        const content = await odRunClient.fileText(projectId, path);
        return { path, content, truncated: false, binary: false };
      },
    }),
    [linked, projectId, storedDocs],
  );
  const path = linkId && view?.path ? view.path : null;
  const source: StageSourceInfo = path
    ? {
        kind: 'native',
        path,
        branch: branchLabel(view?.git ?? null),
        busy,
        onRefresh: () => setTick((t) => t + 1),
        // F722 on a native project (Aside review, 14 Dec): the same Unlink as a linked folder. It takes the folder
        // off this project and removes the link record, as S60's Unlink on 08 Deployment does; the folder stays.
        onUnlink: () => {
          if (!linkId) return;
          setBusy(true);
          void setProjectLink(projectId, {})
            .then(() => unlinkLink(linkId).catch(() => undefined))
            .then(
              () => onUnlinked(),
              () => undefined,
            )
            .finally(() => setBusy(false));
        },
      }
    : { kind: 'native', path: null, branch: 'No git', onLink };
  return { view, reader, source, refresh: () => setTick((t) => t + 1), interview, acceptedSpec };
}
