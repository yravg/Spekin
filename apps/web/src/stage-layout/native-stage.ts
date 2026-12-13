// Item 91: the native live project's files and tasks in the one shape. Until the project is linked to a
// folder (S60 Link) the Files tab shows the engine files of the project; after it, the folder.
import { useEffect, useMemo, useState } from 'react';
import { odRunClient } from '../data/od-run';
import { fetchContracts, setProjectLink, unlinkLink } from '../data/api';
import type { ContractsResponse } from '@spekin/contracts';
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
): { view: StageView | null; reader: StageReader; source: StageSourceInfo; refresh: () => void } {
  const [view, setView] = useState<StageView | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const linked = useMemo(() => (linkId ? liveLinkedProject() : null), [linkId]);
  useEffect(() => {
    let live = true;
    setView(null);
    const tickets = Promise.resolve()
      .then(() => fetchContracts(projectId))
      .then(ledgerTasks, () => [] as StageView['tasks']);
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
    void Promise.all([base, tickets]).then(([v, t]) => live && setView({ ...v, tasks: [...v.tasks, ...t] }));
    return () => {
      live = false;
    };
  }, [projectId, projectName, linkId, linked, tick]);
  const reader: StageReader = useMemo(
    () =>
      linked ?? {
        async content(_id, path) {
          const content = await odRunClient.fileText(projectId, path);
          return { path, content, truncated: false, binary: false };
        },
      },
    [linked, projectId],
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
  return { view, reader, source, refresh: () => setTick((t) => t + 1) };
}
