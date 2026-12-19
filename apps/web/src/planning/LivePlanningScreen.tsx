import { FilesTab, StagePartTab } from '../stage-layout/FilesTab';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { AcceptedArtifact, PlanningArtifact } from '@spekin/contracts';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { LIVE_DOMAINS } from '../projects/ProjectsHome';
import { LiveRunChat } from '../shell/LiveChatParts';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { ARTIFACTS, draftState, type DraftState, type LivePlanning, type PlanningState } from './live-planning';
import { changePrompt, isAnswersPrompt, parseInterview, revisePrompt, startPrompt, type ChangedAnswer, type PlanningBrief } from './live-prompts';
import { Markdown } from './Markdown';

// S04 interview, S05 decision log, S06 pitch and S07 spec of a real project (card OD-A7): the
// planning chat that runs the agent, and the Markdown files it wrote, each with its draft state.
// Only the Accept button accepts. Sample mode never draws this.

const changedWords = (n: number) => n + (n === 1 ? ' changed answer' : ' changed answers');

function statusFor(kind: DraftState, acceptedRev: number | undefined): ['mute' | 'warn' | 'ok', string] {
  if (kind === 'missing') return ['mute', 'Not written'];
  if (kind === 'draft') return ['warn', 'Draft'];
  if (kind === 'accepted') return ['ok', 'Accepted r' + acceptedRev];
  return ['warn', 'Draft changed since r' + acceptedRev];
}

function Interview({ text, edits, onAnswer }: { text: string; edits: PlanningState['edits']; onAnswer: (id: string, value: string, proposed: string) => void }) {
  const { intro, questions, rest } = parseInterview(text);
  if (!questions.length) return <Markdown text={text} />;
  return (
    <>
      <Markdown text={intro} />
      {questions.map((q) => (
        <div className="ap-live-q" key={q.id} data-question={q.id}>
          <h3>
            {q.id}. {q.question}
          </h3>
          <textarea
            aria-label={'Answer to ' + q.id}
            rows={Math.min(8, Math.max(2, Math.ceil((edits[q.id] ?? q.answer).length / 70)))}
            value={edits[q.id] ?? q.answer}
            onChange={(e) => onAnswer(q.id, e.target.value, q.answer)}
          />
          {q.assumption ? <p className="ap-live-state">Assumption: {q.assumption}</p> : null}
        </div>
      ))}
      {rest ? <Markdown text={rest} /> : null}
    </>
  );
}

/** The answers that differ from what interview.md proposes. */
function changedAnswers(state: PlanningState): ChangedAnswer[] {
  return parseInterview(state.drafts.interview?.text ?? '').questions.flatMap((q) => {
    const answer = state.edits[q.id]?.trim();
    return answer && answer !== q.answer ? [{ id: q.id, question: q.question, answer }] : [];
  });
}

export function LivePlanningScreen({
  project,
  chat,
  planning,
  artifact,
  banner,
  acceptedFallback,
  draftFallback,
  onAcceptFallbackDraft,
}: {
  project: LiveProject;
  chat: LiveChat;
  planning: LivePlanning;
  artifact: PlanningArtifact;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
  /** Accepted revision from the project store (prevents `?artifact=spec` from showing "Not written spec.md" against an accepted revision). */
  acceptedFallback?: AcceptedArtifact | null;
  /** Specification draft compiled from an accepted PRD when no OpenDesign `spec.md` draft exists. */
  draftFallback?: string | null;
  /** Accepts `draftFallback` as the next spec revision when clicked from `?artifact=spec`. */
  onAcceptFallbackDraft?: () => void;
}) {
  const talk = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const state = useSyncExternalStore(planning.subscribe, planning.state, planning.state);
  const navigate = useNavigate();
  useEffect(() => {
    void planning.load();
  }, [planning]);

  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const here = ARTIFACTS.find((a) => a.id === artifact)!;
  const brief: PlanningBrief = { idea: project.idea, domain: LIVE_DOMAINS.find((d) => d.id === project.domain)?.name ?? null };
  const busy = state.running || talk.run !== null;
  const ready = state.at === 'ready';
  const effectiveAccepted = state.accepted[artifact] ?? (artifact === 'spec' ? (acceptedFallback ?? undefined) : undefined);
  const engineDraft = state.drafts[artifact];
  const fallbackDraftText =
    artifact === 'spec' && !engineDraft && draftFallback
      ? !effectiveAccepted || draftFallback.trim() !== effectiveAccepted.content.trim()
        ? draftFallback
        : undefined
      : undefined;
  const effectiveState: Pick<PlanningState, 'drafts' | 'accepted'> = {
    drafts: {
      ...state.drafts,
      ...(artifact === 'spec' && fallbackDraftText
        ? { spec: { text: fallbackDraftText, mtime: 0, size: fallbackDraftText.length } }
        : {}),
    },
    accepted: {
      ...state.accepted,
      ...(artifact === 'spec' && effectiveAccepted ? { spec: effectiveAccepted } : {}),
    },
  };
  const written = ARTIFACTS.filter((a) => effectiveState.drafts[a.id] || effectiveState.accepted[a.id]);
  const text = engineDraft?.text ?? fallbackDraftText ?? effectiveAccepted?.content;
  const kind = draftState(effectiveState, artifact);
  const [tone, words] = statusFor(kind, effectiveAccepted?.n);
  const changed = changedAnswers(state);
  const unsent = artifact === 'interview' && changed.length > 0;
  const accepted = effectiveAccepted;
  const hasAcceptableDraft = Boolean((engineDraft || (fallbackDraftText && onAcceptFallbackDraft)) && kind !== 'accepted');
  const requirements = artifact === 'spec' && text ? new Set(text.match(/^#{2,4}\s+R-\d+\b/gm)?.map((m) => m.replace(/^#+\s+/, ''))).size : 0;

  const models = () => navigate(base + 'usage');
  const start = () => void planning.start(startPrompt(brief));
  const update = () => void planning.start(revisePrompt({ ...brief, answers: changed }), { clearEdits: true });
  const writeMissing = () => void planning.start(changePrompt('Write ' + here.file + ', which is missing.', brief));

  return (
    <>
      <LiveRunChat
        scope="planning"
        chat={chat}
        projectId={project.id}
        title="Planning chat"
        sub={busy ? 'Working' : written.length ? written.length + ' of ' + ARTIFACTS.length + ' written' : 'Nothing written yet'}
        placeholder={written.length ? 'Ask for a change to the plan…' : 'Add something the plan should consider…'}
        intro="Start planning: your own agent writes an interview, a decision log, a pitch and a specification from your idea, as drafts."
        disabled={busy || !ready}
        onSubmit={(asked) => planning.start(changePrompt(asked, brief))}
        onResend={(asked) => void planning.start(asked, { clearEdits: isAnswersPrompt(asked) })}
      />
      <section className="sp-main" aria-label="Work area" data-screen={here.screen}>
        {banner}
        <div className="sp-tabs" role="tablist" aria-label="Planning artifacts" data-feature="F104">
          {ARTIFACTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              className="sp-tab"
              aria-selected={a.id === artifact}
              data-does={'Shows ' + a.name + ' in the work area'}
              data-feature="F104"
              onClick={() => navigate(base + (a.id === 'spec' ? 'spec?artifact=spec' : a.id === 'interview' ? 'planning' : 'planning?artifact=' + a.id))}
            >
              {a.name}
            </button>
          ))}
          <FilesTab />
          <StagePartTab onClick={() => navigate(base + (artifact === 'spec' ? 'spec' : 'planning') + '?tab=part')} />
          <span className="sp-fill" />
          <Btn label="Export" sm icon="download" does="Opens the export: the accepted planning files and DESIGN.md as a zip of Markdown" feature="F521" onClick={() => navigate(base + 'spec/export')} />
        </div>
        {ready && state.readProblem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>The planning files could not be read.</b> {state.readProblem} The screen shows what was read last.
            </p>
          </div>
        ) : null}
        {state.problem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>Not accepted.</b> {state.problem} Read the draft again, then accept it.
            </p>
          </div>
        ) : null}
        <div className="sp-work">
          <div className="sp-doc ap-live-doc">
            {state.at === 'loading' && text === undefined ? (
              <p className="ap-live-wait" role="status">
                Reading the planning files…
              </p>
            ) : state.at === 'failed' && text === undefined ? (
              <>
                <p role="alert">The planning of this project could not be read: {state.failure} Check that npm run app is still running.</p>
                <div className="ap-live-actions">
                  <Btn label="Try again" cls="ink" does="Reads the planning files again" feature="F103" onClick={() => void planning.load()} />
                </div>
              </>
            ) : (
              <>
                <div className="meta" data-draft-state={kind}>
                  <Pill tone={tone} label={words} />
                  <span>{here.file}</span>
                  {requirements ? <span>{requirements + (requirements === 1 ? ' requirement' : ' requirements')}</span> : null}
                </div>
                {text !== undefined ? (
                  <>
                    <div className="ap-live-actions">
                      {hasAcceptableDraft ? (
                        <button
                          type="button"
                          className="sp-btn ink"
                          disabled={busy || unsent || state.accepting !== null}
                          data-does={'Accepts ' + here.file + ' exactly as shown and records it as ' + 'r' + ((accepted?.n ?? 0) + 1)}
                          data-feature="F432"
                          onClick={() => {
                            if (engineDraft) void planning.accept(artifact);
                            else onAcceptFallbackDraft?.();
                          }}
                        >
                          {accepted ? 'Accept as r' + (accepted.n + 1) : 'Accept draft'}
                        </button>
                      ) : null}
                      {artifact === 'interview' && parseInterview(text).questions.length ? (
                        <button
                          type="button"
                          className="sp-btn ghost"
                          disabled={busy || !changed.length}
                          data-does="Runs your agent with the changed answers; it rewrites the four drafts"
                          data-feature="F411"
                          onClick={update}
                        >
                          {changed.length ? 'Update planning (' + changedWords(changed.length) + ')' : 'Update planning'}
                        </button>
                      ) : null}
                    </div>
                    {busy ? (
                      <p className="ap-live-state" role="status">
                        {(talk.run?.agentName ?? 'The agent') + ' is working. Accept is possible when the run has ended.'}
                      </p>
                    ) : null}
                    {unsent ? <p className="ap-live-state">Your changed answers are not in the files yet. Update planning first, then accept.</p> : null}
                    {artifact === 'interview' && state.drafts.interview ? (
                      <Interview text={text} edits={state.edits} onAnswer={planning.setAnswer} />
                    ) : (
                      <Markdown text={text} />
                    )}
                  </>
                ) : (
                  <>
                    <h2>{here.name}</h2>
                    {state.running ? (
                      <p role="status">{(talk.run?.agentName ?? 'The agent') + ' is writing the planning files. ' + here.file + ' appears here when it is written.'}</p>
                    ) : written.length ? (
                      <>
                        <p>{here.file} is not written yet.</p>
                        <div className="ap-live-actions">
                          <button type="button" className="sp-btn ink" disabled={busy} data-does={'Runs your agent to write ' + here.file + ' from the other planning files'} data-feature="F411" onClick={writeMissing}>
                            Write {here.file}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p>Planning writes an interview, a decision log, a pitch and a specification from your idea. They are drafts until you accept them.</p>
                        <h3>Your idea</h3>
                        <p className="ap-live-quote">{project.idea || 'No idea was recorded for this project.'}</p>
                        <div className="ap-live-actions">
                          <button type="button" className="sp-btn ink" disabled={busy} data-does="Runs your agent to write the four planning drafts; the run holds credits first" data-feature="F411" onClick={start}>
                            Start planning
                          </button>
                          <Btn label="Go to Design" cls="ghost" does="Opens the Design stage of this project, where your agent draws screens" feature="F102" onClick={() => navigate(base + 'design')} />
                          <Btn label="See the agents on this computer" cls="ghost" does="Opens Models and usage: the agents the engine found and the credits of this project" feature="F111" onClick={models} />
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
