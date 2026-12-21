import type { StageTone } from '@spekin/contracts';

export const STAGE_NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'] as const;

export const STAGE_SCREEN_IDS = ['S65', 'S66', 'S67', 'S68', 'S69', 'S70', 'S71', 'S72'] as const;

export const STAGE_STATUS_TEXT: Record<StageTone, string> = {
  ok: 'Ready',
  half: 'In progress',
  ring: 'Not started',
  warn: 'Needs review',
  bad: 'Blocked',
};

export type PipelineStageState = 'done' | 'current' | 'upcoming';

export interface StageMark {
  name: string;
  tone: StageTone;
}

/** Maps a stage tone to its S65–S72 pipeline marker state (done / current / upcoming). */
export function stagePipelineState(tone: StageTone): PipelineStageState {
  if (tone === 'ok') return 'done';
  if (tone === 'ring') return 'upcoming';
  return 'current';
}

/** Reconciles the 8 stage dot tones with a clear, self-explanatory readiness label. */
export function readinessSummary(marks: StageMark[]): string {
  const ready = marks.filter((m) => m.tone === 'ok').length;
  if (ready === marks.length && marks.length > 0) return `${ready} of ${marks.length} ready`;
  const attention =
    marks.find((m) => m.tone === 'bad') ??
    marks.find((m) => m.tone === 'warn') ??
    marks.find((m) => m.tone === 'half');
  if (attention) {
    return `${ready} of ${marks.length} ready · ${attention.name} ${STAGE_STATUS_TEXT[attention.tone].toLowerCase()}`;
  }
  const next = marks.find((m) => m.tone === 'ring');
  if (next && ready > 0) {
    return `${ready} of ${marks.length} ready · ${next.name} not started`;
  }
  return `${ready} of ${marks.length} ready · Not started`;
}

/** Picks the single summary dot tone for a project row in the sidebar Recent list. */
export function summaryDotTone(tones: StageTone[]): StageTone {
  return (
    tones.find((t) => t === 'bad') ??
    tones.find((t) => t === 'warn') ??
    tones.find((t) => t === 'half') ??
    (tones.length > 0 && tones.every((t) => t === 'ok') ? 'ok' : 'ring')
  );
}

/** Visual S65–S72 stage pipeline strip with done/current/upcoming markers, tooltips, and accessible readiness label (F736). */
export function StageProgress({ marks }: { marks: StageMark[] }) {
  const summary = readinessSummary(marks);
  const groupLabel = 'Stages: ' + marks.map((m) => `${m.name} ${STAGE_STATUS_TEXT[m.tone].toLowerCase()}`).join(', ');
  return (
    <div className="int-cm int-pipe" data-feature="F736">
      <span className="int-mk int-pipe-track" role="group" aria-label={groupLabel}>
        {marks.map((m, idx) => {
          const screenId = STAGE_SCREEN_IDS[idx] ?? `S${65 + idx}`;
          const state = stagePipelineState(m.tone);
          const tip = `${m.name} — ${STAGE_STATUS_TEXT[m.tone]}`;
          return (
            <span
              key={m.name}
              className={'dot ' + m.tone}
              data-stage-screen={screenId}
              data-stage-state={state}
              tabIndex={0}
              role="img"
              aria-label={`${screenId} ${tip}`}
              data-tip={tip}
              title={`${screenId} · ${tip}`}
            />
          );
        })}
      </span>
      <em className="int-cm-txt">{summary}</em>
    </div>
  );
}
