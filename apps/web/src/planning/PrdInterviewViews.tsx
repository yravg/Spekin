import { useState } from 'react';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { SkeletonLines } from '../stages/RealStageViews';

// S63 Planning for real projects: the PRD interview (plan line 16; F661 to F670).
// Pure presentational components mirroring docs/design/spekin-canvas/boards-real.mjs (classes in real.css).

export interface InterviewDecisionRow {
  id: string;
  question: string;
  answer: string;
  decisionId: string;
  skipped?: boolean;
}

export interface PrdSectionView {
  n: string;
  heading: string;
  body: string;
}

export function InterviewProgressBar({
  current,
  segments,
  onEnough,
  busy,
}: {
  current: number;
  /** 12 statuses: 'done' | 'skip' | 'cur' | '' */
  segments: ('done' | 'skip' | 'cur' | '')[];
  onEnough: () => void;
  busy?: boolean;
}) {
  return (
    <div className="rea-ivbar" data-feature="F663">
      <span className="c">Question {current} of 12 at most</span>
      <span className="gpa-seg12" aria-hidden="true">
        {segments.map((cls, i) => (
          <i key={i} className={cls || undefined} />
        ))}
      </span>
      <span className="sp-fill" />
      {busy ? (
        <button type="button" className="sp-btn ink" disabled title="Cukup, buat PRD" data-does="Writing the PRD from the recorded decisions" data-feature="F664">
          Writing the PRD…
        </button>
      ) : (
        <button
          type="button"
          className="sp-btn ink"
          title="Cukup, buat PRD"
          data-does="Stops the interview, lists what is still open, then writes the PRD from the decisions so far (Indonesian: Cukup, buat PRD)"
          data-feature="F664"
          onClick={onEnough}
        >
          Enough, write the PRD
        </button>
      )}
    </div>
  );
}

export function InterviewStartCard({
  projectName,
  idea,
  onStart,
  onEditIdea,
  editingIdea,
  draftIdea,
  onDraftIdeaChange,
  onSaveIdea,
  onCancelEditIdea,
}: {
  projectName: string;
  idea: string;
  onStart: () => void;
  onEditIdea: () => void;
  editingIdea?: boolean;
  draftIdea?: string;
  onDraftIdeaChange?: (v: string) => void;
  onSaveIdea?: () => void;
  onCancelEditIdea?: () => void;
}) {
  return (
    <div className="rea-scard rea-start" data-feature="F661">
      <span className="rea-sk">Planning · {projectName}</span>
      <h2>Let’s write the PRD together</h2>
      {editingIdea && onDraftIdeaChange ? (
        <label className="rea-fl">
          <span>Project idea</span>
          <textarea
            className="rea-in"
            rows={3}
            style={{ height: 'auto', padding: '8px 10px' }}
            value={draftIdea ?? idea}
            onChange={(e) => onDraftIdeaChange(e.target.value)}
          />
          <div className="rea-acts" style={{ marginTop: 8 }}>
            <Btn label="Save idea" sm cls="ink" does="Saves the updated idea text" feature="F661" onClick={onSaveIdea ?? (() => undefined)} />
            <Btn label="Cancel" sm cls="plain" does="Cancels editing the idea" feature="F661" onClick={onCancelEditIdea ?? (() => undefined)} />
          </div>
        </label>
      ) : (
        <p className="rea-idea">“{idea}”</p>
      )}
      <p>
        I ask one question at a time, each with a recommended answer you can accept, edit or skip. Every answer becomes a decision. When you are
        done, or after 12 questions, I write the PRD for you to accept.
      </p>
      <div className="rea-acts">
        <Btn
          label="Start the interview"
          cls="ink"
          icon="comment"
          does="Asks question 1; your agent prepares it from the idea and the domain"
          feature="F661"
          onClick={onStart}
        />
        <Btn
          label="Edit the idea"
          does="Opens the idea text to change it before the first question"
          feature="F661"
          onClick={onEditIdea}
        />
      </div>
      <p className="rea-fine">
        No files are written in one go: the old one-shot drafts (interview, decisions, pitch and spec at once) are gone for real projects.
      </p>
    </div>
  );
}

export function InterviewQuestionCard({
  index,
  question,
  recommended,
  alternatives,
  nextDecisionId,
  onAccept,
  onSkip,
}: {
  index: number;
  question: string;
  recommended: string;
  alternatives: string[];
  nextDecisionId: string;
  onAccept: (answer: string) => void;
  onSkip: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [custom, setCustom] = useState(recommended);

  return (
    <div className="gpa-q" data-feature="F662">
      <div className="k">
        Question {index} of 12 at most
        <span className="sp-fill" />
        <Pill tone="mute" label="One question at a time" />
      </div>
      <h3>{question}</h3>
      <div className="gpa-rec">
        <div className="t">
          <Icon name="spark" size={12} />
          Recommended answer
        </div>
        {editing ? (
          <textarea
            className="rea-in"
            aria-label="Edit answer"
            rows={2}
            style={{ width: '100%', height: 'auto', padding: '8px 10px', marginTop: 6 }}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        ) : (
          <p>{recommended}</p>
        )}
      </div>
      <div className="gpa-alts">
        Other answers:{' '}
        {alternatives.map((alt) => (
          <button
            key={alt}
            type="button"
            className="gpa-ch"
            data-does={`Uses “${alt}” as the answer`}
            data-feature="F662"
            onClick={() => onAccept(alt)}
          >
            {alt}
          </button>
        ))}
      </div>
      <div className="gpa-acts">
        <Btn
          label="Accept"
          cls="ink"
          icon="check"
          does={`Writes decision ${nextDecisionId} with the question, the answer, the other answers and the time; the next question follows`}
          feature="F662"
          onClick={() => onAccept(editing ? custom : recommended)}
        />
        <Btn
          label="Edit"
          does="Puts the recommendation in the box so you can change it first"
          feature="F662"
          onClick={() => {
            setCustom(recommended);
            setEditing((v) => !v);
          }}
        />
        <Btn
          label="Skip"
          cls="plain"
          does="Records it as an open question in the PRD; nothing is decided"
          feature="F662"
          onClick={onSkip}
        />
        <span className="sp-fill" />
        <span className="gpa-hint">Saved after each answer; a reload comes back here.</span>
      </div>
    </div>
  );
}

export function InterviewLoadingCard({
  questionNum,
  decidedCount,
  onStop,
}: {
  questionNum: number;
  decidedCount: number;
  onStop?: () => void;
}) {
  return (
    <div className="rea-scard" data-feature="F667" aria-busy="true">
      <span className="rea-sk">Loading</span>
      <div className="k">Question {questionNum} of 12 at most</div>
      <h3>
        <span className="rea-spin" aria-hidden="true" />
        Writing the next question…
      </h3>
      <SkeletonLines />
      <p className="rea-fine">Your agent reads the idea and the {decidedCount} decisions. Usually 5 to 15 s.</p>
      <Btn
        label="Stop"
        sm
        cls="plain"
        does="Stops this question; your answers so far stay saved"
        feature="F667"
        onClick={onStop ?? (() => undefined)}
      />
    </div>
  );
}

export function InterviewErrorCard({
  totalAnswers,
  decidedCount,
  skippedCount,
  questionNum,
  onTryAgain,
  onOpenModels,
}: {
  totalAnswers: number;
  decidedCount: number;
  skippedCount: number;
  questionNum: number;
  onTryAgain: () => void;
  onOpenModels: () => void;
}) {
  return (
    <div className="rea-scard" data-feature="F667" role="alert">
      <span className="rea-sk">Error</span>
      <h3>The agent did not answer</h3>
      <p>
        No agent was found on this computer, or it stopped. Your {totalAnswers} answers ({decidedCount} decided, {skippedCount} skipped) are
        saved.
      </p>
      <div className="rea-acts">
        <Btn
          label="Try again"
          sm
          cls="ink"
          icon="history"
          does={`Asks for question ${questionNum} again`}
          feature="F667"
          onClick={onTryAgain}
        />
        <Btn
          label="Open Models and usage"
          sm
          does="Opens Models and usage (S36) to pick or check an agent"
          feature="F667"
          onClick={onOpenModels}
        />
      </div>
    </div>
  );
}

export function PrdDocumentCard({
  revision,
  decidedCount,
  openCount,
  sections,
  nextQuestionNum,
  onAccept,
  onAskChange,
  onBackToInterview,
  busy,
  accepted,
  onClose,
}: {
  revision: number;
  decidedCount: number;
  openCount: number;
  sections: PrdSectionView[];
  nextQuestionNum: number;
  onAccept: () => void;
  onAskChange: () => void;
  onBackToInterview: () => void;
  busy?: boolean;
  /** Read-only view of an already-accepted PRD revision (no Accept action). */
  accepted?: boolean;
  onClose?: () => void;
}) {
  return (
    <div className="rea-prd" data-feature="F668">
      <div className="rea-prdh">
        <b>prd.md</b>
        <Pill tone={accepted ? 'ok' : 'warn'} label={accepted ? `r${revision} · accepted` : `r${revision} · to accept`} />
        <span>
          written from {decidedCount} {decidedCount === 1 ? 'decision' : 'decisions'} and {openCount} open{' '}
          {openCount === 1 ? 'question' : 'questions'} · saved in this project
        </span>
      </div>
      {sections.map((s) => (
        <section className="rea-psec" key={s.n}>
          <h4>
            <i>{s.n}</i>
            {s.heading}
          </h4>
          <p>{s.body}</p>
        </section>
      ))}
      <div className="rea-acts">
        {accepted ? (
          <Btn
            label="Back to next steps"
            cls="plain"
            does="Returns to the Planning hand-off steps"
            feature="F668"
            onClick={onClose ?? onBackToInterview}
          />
        ) : (
          <>
            {busy ? (
              <button type="button" className="sp-btn ink" disabled data-does="Accepting this PRD revision" data-feature="F668">
                Accepting…
              </button>
            ) : (
              <Btn
                label={`Accept PRD r${revision}`}
                cls="ink"
                icon="check"
                does={`Accepts r${revision}: Planning becomes Ready and Specification gets a draft from it to review`}
                feature="F668"
                onClick={onAccept}
              />
            )}
            <Btn
              label="Ask for a change"
              does={`Puts the PRD into the chat as context; the change becomes r${revision + 1} for you to accept`}
              feature="F668"
              onClick={onAskChange}
            />
            <Btn
              label="Back to the interview"
              cls="plain"
              does={`Reopens the interview at question ${nextQuestionNum}; the PRD is written again when you stop`}
              feature="F668"
              onClick={onBackToInterview}
            />
          </>
        )}
      </div>
    </div>
  );
}

export function HandOffFlowCard({
  revision,
  specAcceptedRevision,
  breakdownAcceptedRevision,
  ticketCount = 0,
  contractCount = 0,
  onReviewSpec,
  onOpenPrd,
  onOpenBreakdown,
  onOpenContracts,
}: {
  revision: number;
  /** When set, Specification is accepted at this revision and step 03 becomes actionable. */
  specAcceptedRevision?: number | null;
  /** When set, the ticket breakdown is accepted at this revision and steps 03 & 04 are done. */
  breakdownAcceptedRevision?: number | null;
  ticketCount?: number;
  contractCount?: number;
  onReviewSpec: () => void;
  onOpenPrd: () => void;
  onOpenBreakdown?: () => void;
  onOpenContracts?: () => void;
}) {
  const specDone = Boolean(specAcceptedRevision);
  const breakdownDone = Boolean(breakdownAcceptedRevision && ticketCount > 0);
  const contractsCount = contractCount > 0 ? contractCount : ticketCount;
  const steps: [string, string, string, string, 'done' | 'now' | 'next'][] = [
    ['01', `PRD r${revision} accepted`, 'Planning is Ready. The PRD is the source for everything below.', 'done', 'done'],
    specDone
      ? [
          '02',
          `Spec r${specAcceptedRevision} accepted`,
          'Specification is accepted and its requirements now drive stages 04 to 07.',
          'done',
          'done',
        ]
      : [
          '02',
          `Spec draft from PRD r${revision}`,
          'Specification gets a draft spec with requirement ids, for you to review and accept.',
          'to review',
          'now',
        ],
    breakdownDone
      ? [
          '03',
          `Ticket breakdown r${breakdownAcceptedRevision} accepted`,
          `${ticketCount} ${ticketCount === 1 ? 'ticket' : 'tickets'} with acceptance criteria accepted from spec r${specAcceptedRevision ?? 1}.`,
          `done · ${ticketCount} ${ticketCount === 1 ? 'ticket' : 'tickets'}`,
          'done',
        ]
      : [
          '03',
          'Ticket breakdown',
          'A proposal of tickets with acceptance criteria. No ticket exists before you accept it.',
          specDone ? 'to review' : 'waits',
          specDone ? 'now' : 'next',
        ],
    breakdownDone
      ? [
          '04',
          'Contracts per ticket',
          `${contractsCount} ${contractsCount === 1 ? 'contract' : 'contracts'} derived from the accepted tickets into 04 to 07 (S60).`,
          `done · ${contractsCount} ${contractsCount === 1 ? 'contract' : 'contracts'}`,
          'done',
        ]
      : ['04', 'Contracts per ticket', 'Each accepted ticket writes its contract and checks into 04 to 07 (S60).', 'waits', 'next'],
    ['05', 'Build, test, release', 'Evidence fills the stages; a version tag moves the project into Deployment.', 'waits', 'next'],
  ];
  return (
    <div className="rea-prd" data-feature="F670">
      <div className="rea-prdh">
        <b>What happens next</b>
        <span>each step waits for your accept; nothing skips ahead</span>
      </div>
      <ol className="rea-flow">
        {steps.map(([n, h, p, st, k]) => (
          <li className={k} key={n}>
            <i>{n}</i>
            <div>
              <b>{h}</b>
              <p>{p}</p>
            </div>
            <Pill tone={k === 'done' ? 'ok' : k === 'now' ? 'acc' : 'mute'} label={st} />
          </li>
        ))}
      </ol>
      <div className="rea-acts">
        {breakdownDone && onOpenContracts ? (
          <>
            <Btn
              label="Open 04 Frontend contracts"
              cls="ink"
              does="Opens 04 Frontend to inspect and run the contracts derived from the accepted tickets"
              feature="F670"
              onClick={onOpenContracts}
            />
            {onOpenBreakdown ? (
              <Btn
                label="Review the ticket breakdown"
                does="Opens the accepted ticket breakdown and its contract links"
                feature="F750"
                onClick={onOpenBreakdown}
              />
            ) : null}
          </>
        ) : specDone && onOpenBreakdown ? (
          <>
            <Btn
              label="Review the ticket breakdown"
              cls="ink"
              does="Opens the ticket breakdown proposal derived from the accepted specification"
              feature="F750"
              onClick={onOpenBreakdown}
            />
            {onOpenContracts ? (
              <Btn
                label="Open 04 Frontend contracts"
                does="Opens 04 Frontend to inspect and run the contracts derived from the accepted specification"
                feature="F670"
                onClick={onOpenContracts}
              />
            ) : null}
          </>
        ) : specDone && onOpenContracts ? (
          <>
            <Btn
              label="Open 04 Frontend contracts"
              cls="ink"
              does="Opens 04 Frontend to inspect and run the contracts derived from the accepted specification"
              feature="F670"
              onClick={onOpenContracts}
            />
            <Btn
              label={`Open accepted spec r${specAcceptedRevision}`}
              does={`Opens 02 Specification on accepted spec r${specAcceptedRevision}`}
              feature="F670"
              onClick={onReviewSpec}
            />
          </>
        ) : (
          <Btn
            label="Review the spec draft"
            cls="ink"
            does={`Opens 02 Specification on the draft made from PRD r${revision}`}
            feature="F670"
            onClick={onReviewSpec}
          />
        )}
        <Btn
          label="Open the PRD"
          does={`Opens prd.md r${revision}, read-only, with its decisions`}
          feature="F670"
          onClick={onOpenPrd}
        />
      </div>
    </div>
  );
}

export function InterviewSidebar({
  decisions,
  mode,
  committedInFolder,
  onSelectDecision,
}: {
  decisions: InterviewDecisionRow[];
  mode: 'asking' | 'prd' | 'hand';
  committedInFolder?: boolean;
  onSelectDecision?: (id: string) => void;
}) {
  const decided = decisions.filter((d) => !d.skipped).length;
  const open = decisions.filter((d) => d.skipped).length;

  const decisionsCard = (
    <div className="rea-pc" data-feature="F665">
      <h4>
        Decisions
        <span>
          {decided} decided · {open} open
        </span>
      </h4>
      {decisions.map((d) => (
        <div className="rea-dec" key={d.id} title={d.question}>
          <span className={'dot ' + (d.skipped ? 'warn' : 'ok')} />
          <span className="id">{d.id}</span>
          <b>{d.answer}</b>
          <button
            type="button"
            className="gpa-idb"
            data-does={`Opens ${d.decisionId} in ${d.decisionId.startsWith('OQ') ? 'the open questions' : 'the decision log'}`}
            data-feature="F665"
            onClick={() => onSelectDecision?.(d.decisionId)}
          >
            {d.decisionId}
          </button>
        </div>
      ))}
    </div>
  );

  if (mode === 'asking') {
    const sections: [string, 'ok' | 'half' | 'ring'][] = [
      ['Problem', 'ok'],
      ['Users', decided >= 1 ? 'ok' : 'ring'],
      ['Goals and success', decided >= 2 ? 'ok' : decided >= 1 ? 'half' : 'ring'],
      ['Scope', decided >= 3 ? 'half' : 'ring'],
      ['Requirements', decided >= 6 ? 'half' : 'ring'],
      ['Non-goals', decided >= 10 ? 'ok' : 'ring'],
      ['Open questions', open > 0 ? 'half' : 'ring'],
    ];
    const filled = sections.filter(([n, k]) => n !== 'Open questions' && (k === 'ok' || k === 'half')).length;
    return (
      <aside className="rea-ivside">
        {decisionsCard}
        <div className="rea-pc" data-feature="F666">
          <h4>
            PRD so far<span>{filled} of 7 sections</span>
          </h4>
          {sections.map(([n, k]) => (
            <div className="rea-need" key={n}>
              <span className={'dot ' + k} />
              <span>{n}</span>
            </div>
          ))}
        </div>
      </aside>
    );
  }

  return (
    <aside className="rea-ivside">
      <div className="rea-pc" data-feature="F669">
        <h4>{mode === 'hand' ? 'Kept as' : 'Where it is kept'}</h4>
        <p>
          Own project: in Spekin, as <code>planning/prd.md</code> with its revisions.
        </p>
        {mode === 'hand' ? (
          <p>
            Linked folder: <code>PRD.md</code>, {committedInFolder ? 'committed, not pushed.' : 'committed, not pushed.'}
          </p>
        ) : (
          <p>
            Linked folder: also written to <code>PRD.md</code> in the folder after you accept, as a commit you can see. Never pushed without your
            confirm.
          </p>
        )}
      </div>
      {decisionsCard}
    </aside>
  );
}
