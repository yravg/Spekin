import { StageHost } from '../stage-layout/StageHost';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { BreakdownView, InterviewState } from '@spekin/contracts';
import {
  acceptPrdDraft,
  answerInterview,
  backToInterview,
  fetchBreakdown,
  fetchContracts,
  fetchInterview,
  generatePrd,
  startInterviewRun,
} from '../data/api';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { LiveRunChat } from '../shell/LiveChatParts';
import {
  HandOffFlowCard,
  InterviewErrorCard,
  InterviewLoadingCard,
  InterviewProgressBar,
  InterviewQuestionCard,
  InterviewSidebar,
  InterviewStartCard,
  PrdDocumentCard,
  type InterviewDecisionRow,
} from './PrdInterviewViews';

// S63 Planning for real projects: the PRD interview (plan line 16; F661 to F670).
// Wired to /api/projects/{id}/planning/interview, /start, /answer, /prd, /prd/accept, /back.

export function LivePrdInterviewScreen({
  project,
  chat,
  banner,
  specAcceptedRevision,
  onStagesChanged,
}: {
  project: LiveProject;
  chat: LiveChat;
  banner?: ReactNode;
  specAcceptedRevision?: number | null;
  onStagesChanged?: () => void;
}) {
  const navigate = useNavigate();
  const base = '/p/' + encodeURIComponent(project.id) + '/';

  const [iv, setIv] = useState<InterviewState | null>(null);
  const [breakdown, setBreakdown] = useState<BreakdownView | null>(null);
  const [contractCount, setContractCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingIdea, setEditingIdea] = useState(false);
  const [draftIdea, setDraftIdea] = useState(project.idea);
  const [viewingPrdReadOnly, setViewingPrdReadOnly] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await fetchInterview(project.id);
      setIv(next);
      setDraftIdea(next.idea || project.idea);
      if (specAcceptedRevision) {
        const [bd, cr] = await Promise.all([
          fetchBreakdown(project.id).catch(() => null),
          fetchContracts(project.id).catch(() => null),
        ]);
        setBreakdown(bd);
        setContractCount(cr?.contracts.length ?? 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [project.id, project.idea, specAcceptedRevision]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (fn: () => Promise<InterviewState>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setIv(next);
      onStagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const answers = iv?.answers ?? [];
  const decisions: InterviewDecisionRow[] = answers.map((a) => ({
    id: a.q_id,
    question: a.question,
    answer: a.skipped ? 'Skipped' : a.answer ?? '',
    decisionId: a.decision_id,
    skipped: a.skipped,
  }));

  const currentIdx = iv?.current_question?.index ?? answers.length + 1;
  const segments = Array.from({ length: 12 }, (_, i): 'done' | 'skip' | 'cur' | '' => {
    const ans = answers[i];
    if (ans) return ans.skipped ? 'skip' : 'done';
    if (i === answers.length) return 'cur';
    return '';
  });

  const decidedCount = answers.filter((a) => !a.skipped).length;
  const skippedCount = answers.filter((a) => a.skipped).length;
  const nextDecisionId = `D-${String(decidedCount + 1).padStart(3, '0')}`;
  const prdRev = iv?.accepted_revision ?? iv?.prd?.revision ?? 1;

  const chatIntro =
    !iv || iv.phase === 'start'
      ? 'The interview starts when you press Start the interview.'
      : iv.phase === 'asking'
        ? 'Answer the current question on the right, or type your own answer below.'
        : iv.phase === 'prd_draft'
          ? `PRD r${prdRev} is ready to review. Type a change below to revise it, or accept it on the right.`
          : specAcceptedRevision
            ? `PRD r${prdRev} and Spec r${specAcceptedRevision} are accepted. Ask about Planning or continue to the next stage.`
            : `PRD r${prdRev} is accepted. Review and accept the spec draft in 02 Specification, or ask a question here.`;

  return (
    <>
      <LiveRunChat
        scope="planning"
        chat={chat}
        projectId={project.id}
        title="Planning chat"
        sub={iv?.phase === 'accepted' ? `PRD r${prdRev} accepted` : 'the interview'}
        placeholder="Type your own answer, or ask a question back…"
        intro={chatIntro}
        disabled={busy}
        onSubmit={async (text) => {
          if (iv?.phase === 'asking') {
            await runAction(() => answerInterview(project.id, { answer: text, skip: false }));
            return true;
          }
          if (iv?.phase === 'prd_draft') {
            await runAction(() => generatePrd(project.id, { note: text }));
            return true;
          }
          return chat.send(text);
        }}
        onResend={(text) => void chat.send(text)}
      />
      <StageHost label="Planning" primary={{ label: 'Interview', icon: 'comment', feature: 'F724' }}>
        {banner}
        <div className="rea rea-iv">
          <div className="rea-ivmain">
            {!iv || iv.phase === 'start' ? (
              <InterviewStartCard
                projectName={project.name}
                idea={iv?.idea || project.idea || 'Describe what this project should do.'}
                editingIdea={editingIdea}
                draftIdea={draftIdea}
                onDraftIdeaChange={setDraftIdea}
                onSaveIdea={() => setEditingIdea(false)}
                onCancelEditIdea={() => {
                  setDraftIdea(iv?.idea || project.idea);
                  setEditingIdea(false);
                }}
                onEditIdea={() => setEditingIdea(true)}
                onStart={() => void runAction(() => startInterviewRun(project.id, { idea: draftIdea }))}
              />
            ) : iv.phase === 'asking' ? (
              <>
                <InterviewProgressBar
                  current={Math.min(currentIdx, 12)}
                  segments={segments}
                  busy={busy}
                  onEnough={() => void runAction(() => generatePrd(project.id))}
                />
                {busy ? (
                  <InterviewLoadingCard questionNum={currentIdx} decidedCount={decidedCount} onStop={() => setBusy(false)} />
                ) : error ? (
                  <InterviewErrorCard
                    totalAnswers={answers.length}
                    decidedCount={decidedCount}
                    skippedCount={skippedCount}
                    questionNum={currentIdx}
                    onTryAgain={() => void load()}
                    onOpenModels={() => navigate(base + 'usage')}
                  />
                ) : iv.current_question ? (
                  <InterviewQuestionCard
                    key={iv.current_question.id}
                    index={iv.current_question.index}
                    question={iv.current_question.question}
                    recommended={iv.current_question.recommended}
                    alternatives={iv.current_question.alternatives}
                    nextDecisionId={nextDecisionId}
                    onAccept={(ans) => void runAction(() => answerInterview(project.id, { q_id: iv.current_question?.id, answer: ans, skip: false }))}
                    onSkip={() => void runAction(() => answerInterview(project.id, { q_id: iv.current_question?.id, skip: true }))}
                  />
                ) : null}
              </>
            ) : iv.phase === 'prd_draft' && iv.prd ? (
              <PrdDocumentCard
                revision={iv.prd.revision}
                decidedCount={iv.prd.decided_count}
                openCount={iv.prd.open_count}
                sections={iv.prd.sections}
                nextQuestionNum={Math.min(answers.length + 1, 12)}
                busy={busy}
                onAccept={() => void runAction(() => acceptPrdDraft(project.id, { revision: iv.prd?.revision }))}
                onAskChange={() => void runAction(() => generatePrd(project.id, { note: 'Refined from review' }))}
                onBackToInterview={() => void runAction(() => backToInterview(project.id))}
              />
            ) : iv.phase === 'accepted' ? (
              viewingPrdReadOnly && iv.prd ? (
                <PrdDocumentCard
                  revision={iv.prd.revision}
                  decidedCount={iv.prd.decided_count}
                  openCount={iv.prd.open_count}
                  sections={iv.prd.sections}
                  nextQuestionNum={Math.min(answers.length + 1, 12)}
                  accepted
                  onClose={() => setViewingPrdReadOnly(false)}
                  onAccept={() => setViewingPrdReadOnly(false)}
                  onAskChange={() => setViewingPrdReadOnly(false)}
                  onBackToInterview={() => setViewingPrdReadOnly(false)}
                />
              ) : (
                <HandOffFlowCard
                  revision={prdRev}
                  specAcceptedRevision={specAcceptedRevision}
                  breakdownAcceptedRevision={breakdown?.accepted?.revision ?? null}
                  ticketCount={breakdown?.tickets.length ?? 0}
                  contractCount={contractCount}
                  onReviewSpec={() => navigate(base + 'spec')}
                  onOpenPrd={() => setViewingPrdReadOnly(true)}
                  onOpenBreakdown={() => navigate(base + 'planning?artifact=tickets')}
                  onOpenContracts={() => navigate(base + 'frontend')}
                />
              )
            ) : null}
          </div>

          {iv && iv.phase !== 'start' ? (
            <InterviewSidebar
              decisions={decisions}
              mode={iv.phase === 'asking' ? 'asking' : iv.phase === 'prd_draft' ? 'prd' : 'hand'}
              committedInFolder={iv.committed_in_folder}
              onSelectDecision={() => {
                if (iv.phase === 'accepted' && iv.prd) setViewingPrdReadOnly(true);
              }}
            />
          ) : null}
        </div>
      </StageHost>
    </>
  );
}
