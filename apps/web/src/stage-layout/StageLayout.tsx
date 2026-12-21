// Item 91 (ADR 0003, boards S65-S72): the one stage layout of every Spekin project, extracted from the
// demo's S35 shell (shell/ProjectShell.tsx). Top bar, StageBar 01-08, then the body: chat column on the
// left, artifact tabs with Files and the document viewer in the centre, the Readiness inspector on the
// right. The demo, a native live project and a linked folder are thin adapters that fill it.
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import type { StageId } from '../data/source';
import { publishStagePalette } from '../workspace/stage-palette';
import type { StageKind, StageReader, StageSourceInfo, StageView } from './stage-data';

/** Native 02 Specification review state for PRD-interview projects. */
export interface NativeSpecReview {
  status: 'none' | 'draft' | 'accepted' | 'changed';
  prdRevision: number | null;
  acceptedRevision: number | null;
  requirementCount: number;
  busy: boolean;
  error: string | null;
  onAccept: () => void;
  onOpenPlanning: () => void;
  onOpenContracts?: () => void;
}

/** What the shared parts (Files tab, viewer, Readiness, Tasks, About) read from the layout. */
export interface StageLayoutContext {
  kind: StageKind;
  source: StageSourceInfo;
  stage: StageId;
  stageName: string;
  /** The project's files and tasks in the one shape (null while loading or when there is none). */
  view: StageView | null;
  reader: StageReader | null;
  /** Opens the Files tab (F715) of the current stage. */
  openFiles: (folder?: string) => void;
  /** Opens a file in the document viewer (F716). */
  openFile: (path: string) => void;
  /** Opens a .dc.html or .html design board in the infinite-canvas board viewer. */
  openBoard?: (path: string) => void;
  /** Returns a read-only raw URL for a file inside the project folder, if served. */
  rawUrl?: (path: string) => string;
  /** Native project Specification draft/accept state (from PRD interview + accepted spec revision). */
  specReview?: NativeSpecReview;
}

const Ctx = createContext<StageLayoutContext | null>(null);

/** The layout's context, or null outside a stage layout (stand-alone tests of a work area). */
export function useStageLayout(): StageLayoutContext | null {
  return useContext(Ctx);
}

export function StageLayout({
  screen,
  panel,
  context,
  top,
  stageBar,
  status,
  children,
  rootAttrs,
}: {
  /** The screen number on the root (S65-S72 for stage screens; artifact screens keep theirs). */
  screen: string;
  panel?: string | null;
  context: StageLayoutContext;
  top: ReactNode;
  stageBar: ReactNode;
  /** The status bar naming the data source (null to leave it out, e.g. while loading). */
  status?: ReactNode;
  children: ReactNode;
  rootAttrs?: Record<string, string | undefined>;
}) {
  useEffect(() => {
    publishStagePalette({
      kind: context.kind,
      stage: context.stage,
      stageName: context.stageName,
      view: context.view,
      reader: context.reader,
    });
    return () => publishStagePalette(null);
  }, [context.kind, context.stage, context.stageName, context.view, context.reader]);

  return (
    <Ctx.Provider value={context}>
      <div className="ap-root" data-screen={screen} data-panel={panel ?? undefined} data-source={context.kind} {...rootAttrs}>
        <div className="sp-app" data-screen={screen}>
          {top}
          {stageBar}
          <div className="sp-body">{children}</div>
          {status ?? null}
        </div>
      </div>
    </Ctx.Provider>
  );
}
