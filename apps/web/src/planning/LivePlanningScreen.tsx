import { FilesTab, StagePartTab } from '../stage-layout/FilesTab';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { PlanningArtifact } from '@spekin/contracts';
import type { LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { DOMAINS } from '../projects/ProjectsHome';
import { LiveRunChat } from '../shell/LiveChatParts';
import { Btn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Markdown as UiMarkdown } from '../ui/Markdown';
import { Pill } from '../ui/Pill';
import { ARTIFACTS, draftState, type LivePlanning, type PlanningState } from './live-planning';
import {
  changePrompt,
  isAnswersPrompt,
  parseInterview,
  revisePrompt,
  startPrompt,
  type ChangedAnswer,
  type PlanningBrief,
} from './live-prompts';
import { Markdown } from './Markdown';

// S04 interview, S05 decision log, S06 pitch and S07 spec of a real project (card OD-A7 + Wave C
// requirements coverage matrix): the planning chat that runs the agent, the visual R-ID & question
// coverage matrix, and the Markdown files it wrote, each with its draft state.
// Only the Accept button accepts. Sample mode never draws this.

export type CoverageAcceptStatus = 'open' | 'answered' | 'accepted' | 'rejected';

export interface CoverageRequirementItem {
  id: string;
  title: string;
  body: string;
  status: CoverageAcceptStatus;
}

export interface CoverageQuestionItem {
  id: string;
  question: string;
  currentAnswer: string;
  assumption: string;
  status: CoverageAcceptStatus;
}

export interface PlanningCoverage {
  requirements: CoverageRequirementItem[];
  questions: CoverageQuestionItem[];
  counts: Record<CoverageAcceptStatus, number>;
}

export function coverageToneMeta(status: CoverageAcceptStatus): {
  dot: 'ring' | 'warn' | 'ok' | 'bad';
  pill: 'mute' | 'warn' | 'ok' | 'bad';
  label: string;
} {
  if (status === 'accepted') return { dot: 'ok', pill: 'ok', label: 'Accepted' };
  if (status === 'answered') return { dot: 'warn', pill: 'warn', label: 'Answered' };
  if (status === 'rejected') return { dot: 'bad', pill: 'bad', label: 'Rejected' };
  return { dot: 'ring', pill: 'mute', label: 'Open' };
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const REQ_HEADING_RE = /^(#{2,4})\s+(R-\d+)\b(?:\s*[:.\-–—]?\s*(.*?))?\s*#*\s*$/;
const ANY_HEADING_RE = /^(#{1,6})\s+/;
const Q_HEADING_RE = /^##\s+(Q-?\d+)\s*[.:)\-]?\s*(.*)$/;
const QA_LABEL_RE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?(Answer|Assumption|Status)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i;
const STATUS_LINE_RE = /^\s*(?:>\s*)?(?:[-*]\s+)?(?:\*\*|__)?status(?:\*\*|__)?\s*[:\-–—]\s*(.+)$/i;
const REJECTED_DECISION_RE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?rejected(?:\*\*|__)?\s*:\s*(.+)$/gim;

const normalizeCompare = (s: string) => s.replace(/\s+/g, ' ').trim();

function isRejectedMarker(heading: string, statusLine: string): boolean {
  if (/(?:\(|\[)\s*(?:rejected|dropped)\s*(?:\)|\])/i.test(heading)) return true;
  return /^(?:rejected|dropped)\b/i.test(statusLine.replace(/^[*_`]+|[*_`]+$/g, '').trim());
}

function isOpenMarker(heading: string, statusLine: string): boolean {
  if (/(?:\(|\[)\s*(?:open|tbd|todo|unanswered)\s*(?:\)|\])/i.test(heading)) return true;
  return /^(?:open|tbd|todo|unanswered|pending)\b/i.test(statusLine.replace(/^[*_`]+|[*_`]+$/g, '').trim());
}

function isPlaceholderBody(text: string): boolean {
  const cleaned = text.replace(/^[*_`>\-\s]+|[*_`\s]+$/g, '').trim();
  if (!cleaned) return true;
  return /^(?:tbd|todo|open|unanswered|pending|\?|-|n\/a|\[\s*\])\.?$/i.test(cleaned);
}

interface RawReqBlock {
  id: string;
  title: string;
  rawHeading: string;
  statusLine: string;
  body: string;
}

function parseRawRequirements(markdown: string): RawReqBlock[] {
  if (!markdown) return [];
  const out: RawReqBlock[] = [];
  const seen = new Set<string>();
  let inFence = false;
  let current: {
    id: string;
    level: number;
    title: string;
    rawHeading: string;
    statusLine: string;
    lines: string[];
  } | null = null;

  const flush = () => {
    if (!current) return;
    if (!seen.has(current.id)) {
      seen.add(current.id);
      out.push({
        id: current.id,
        title: current.title,
        rawHeading: current.rawHeading,
        statusLine: current.statusLine,
        body: current.lines.join('\n').trim(),
      });
    }
    current = null;
  };

  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      if (current) current.lines.push(line);
      continue;
    }
    if (!inFence) {
      const reqMatch = REQ_HEADING_RE.exec(line);
      if (reqMatch) {
        flush();
        const level = reqMatch[1]!.length;
        const id = reqMatch[2]!;
        const rawTitle = (reqMatch[3] ?? '').trim();
        const cleanTitle = rawTitle.replace(/\s*(?:\(|\[)\s*(?:rejected|dropped|open|tbd|todo)\s*(?:\)|\])\s*$/i, '').trim();
        current = {
          id,
          level,
          title: cleanTitle,
          rawHeading: line,
          statusLine: '',
          lines: [],
        };
        continue;
      }
      const anyH = ANY_HEADING_RE.exec(line);
      if (current && anyH && anyH[1]!.length <= current.level) {
        flush();
        continue;
      }
    }
    if (current) {
      const st = !inFence ? STATUS_LINE_RE.exec(line) : null;
      if (st && !current.statusLine) {
        current.statusLine = st[1]!.trim();
      } else {
        current.lines.push(line);
      }
    }
  }
  flush();
  return out;
}

interface RawQuestionBlock {
  id: string;
  question: string;
  rawHeading: string;
  statusLine: string;
  answer: string;
  assumption: string;
}

function parseRawQuestions(markdown: string): RawQuestionBlock[] {
  if (!markdown) return [];
  const out: RawQuestionBlock[] = [];
  const seen = new Set<string>();
  let inFence = false;
  let current: {
    id: string;
    question: string;
    rawHeading: string;
    statusLine: string;
    answer: string[];
    assumption: string[];
    into: 'answer' | 'assumption' | null;
  } | null = null;

  const flush = () => {
    if (!current) return;
    if (!seen.has(current.id)) {
      seen.add(current.id);
      out.push({
        id: current.id,
        question: current.question,
        rawHeading: current.rawHeading,
        statusLine: current.statusLine,
        answer: current.answer.join('\n').trim(),
        assumption: current.assumption.join('\n').trim(),
      });
    }
    current = null;
  };

  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      if (current?.into) current[current.into].push(line);
      continue;
    }
    if (!inFence) {
      const qMatch = Q_HEADING_RE.exec(line);
      if (qMatch) {
        flush();
        current = {
          id: qMatch[1]!,
          question: qMatch[2]!.trim(),
          rawHeading: line,
          statusLine: '',
          answer: [],
          assumption: [],
          into: null,
        };
        continue;
      }
      if (current && ANY_HEADING_RE.test(line)) {
        flush();
        continue;
      }
    }
    if (!current) continue;
    const label = !inFence ? QA_LABEL_RE.exec(line) : null;
    if (label) {
      const kind = label[1]!.toLowerCase();
      const val = label[2]!;
      if (kind === 'status') {
        current.statusLine = val.trim();
        current.into = null;
      } else {
        current.into = kind as 'answer' | 'assumption';
        current[current.into].push(val);
      }
    } else if (current.into) {
      current[current.into].push(line);
    }
  }
  flush();
  return out;
}

function parseRejectedDecisions(markdown: string): { reqs: Set<string>; qs: Set<string> } {
  const reqs = new Set<string>();
  const qs = new Set<string>();
  if (!markdown) return { reqs, qs };
  for (const m of markdown.matchAll(REJECTED_DECISION_RE)) {
    const text = m[1] ?? '';
    for (const rm of text.matchAll(/\b(R-\d+)\b/g)) reqs.add(rm[1]!);
    for (const qm of text.matchAll(/\b(Q-?\d+)\b/g)) qs.add(qm[1]!);
  }
  return { reqs, qs };
}

/**
 * Pure deterministic parser building the R-ID chip coverage grid and per-question accept states
 * (`open` | `answered` | `accepted` | `rejected`) from `PlanningState`.
 */
export function parsePlanningCoverage(
  state: Pick<PlanningState, 'drafts' | 'accepted' | 'edits'>,
): PlanningCoverage {
  const specDraftText = state.drafts.spec?.text;
  const specAcceptedText = state.accepted.spec?.content;
  const activeSpecText = specDraftText ?? specAcceptedText ?? '';

  const interviewDraftText = state.drafts.interview?.text;
  const interviewAcceptedText = state.accepted.interview?.content;
  const activeInterviewText = interviewDraftText ?? interviewAcceptedText ?? '';

  const decisionsText = state.drafts.decisions?.text ?? state.accepted.decisions?.content ?? '';
  const rejectedFromDecisions = parseRejectedDecisions(decisionsText);

  const activeReqs = parseRawRequirements(activeSpecText);
  const acceptedReqs = parseRawRequirements(specAcceptedText ?? '');
  const acceptedReqMap = new Map(acceptedReqs.map((r) => [r.id, r]));
  const activeReqIds = new Set(activeReqs.map((r) => r.id));

  const requirements: CoverageRequirementItem[] = activeReqs.map((r) => {
    const acc = acceptedReqMap.get(r.id);
    let reqStatus: CoverageAcceptStatus;
    if (isRejectedMarker(r.rawHeading, r.statusLine) || rejectedFromDecisions.reqs.has(r.id)) {
      reqStatus = 'rejected';
    } else if (isOpenMarker(r.rawHeading, r.statusLine) || isPlaceholderBody(r.body)) {
      reqStatus = 'open';
    } else if (
      acc &&
      (specDraftText === undefined ||
        (normalizeCompare(acc.body) === normalizeCompare(r.body) &&
          normalizeCompare(acc.title) === normalizeCompare(r.title)))
    ) {
      reqStatus = 'accepted';
    } else {
      reqStatus = 'answered';
    }
    return {
      id: r.id,
      title: r.title,
      body: r.body,
      status: reqStatus,
    };
  });

  // Requirements previously accepted that were removed from a newer draft show as rejected.
  if (specDraftText !== undefined) {
    for (const acc of acceptedReqs) {
      if (!activeReqIds.has(acc.id)) {
        requirements.push({
          id: acc.id,
          title: acc.title,
          body: acc.body || '_Removed from current draft._',
          status: 'rejected',
        });
      }
    }
  }

  const activeQs = parseRawQuestions(activeInterviewText);
  const acceptedQs = parseRawQuestions(interviewAcceptedText ?? '');
  const acceptedQMap = new Map(acceptedQs.map((q) => [q.id, q]));
  const activeQIds = new Set(activeQs.map((q) => q.id));

  const questions: CoverageQuestionItem[] = activeQs.map((q) => {
    const hasEdit = Object.prototype.hasOwnProperty.call(state.edits, q.id);
    const currentAnswer = (hasEdit ? state.edits[q.id]! : q.answer).trim();
    const acc = acceptedQMap.get(q.id);
    let qStatus: CoverageAcceptStatus;

    if (isRejectedMarker(q.rawHeading, q.statusLine) || rejectedFromDecisions.qs.has(q.id)) {
      qStatus = 'rejected';
    } else if (isOpenMarker(q.rawHeading, q.statusLine) || isPlaceholderBody(currentAnswer)) {
      qStatus = 'open';
    } else if (hasEdit && normalizeCompare(currentAnswer) !== normalizeCompare(q.answer)) {
      qStatus = 'answered';
    } else if (
      acc &&
      (interviewDraftText === undefined || normalizeCompare(acc.answer) === normalizeCompare(currentAnswer))
    ) {
      qStatus = 'accepted';
    } else {
      qStatus = 'answered';
    }

    return {
      id: q.id,
      question: q.question,
      currentAnswer,
      assumption: q.assumption,
      status: qStatus,
    };
  });

  if (interviewDraftText !== undefined) {
    for (const acc of acceptedQs) {
      if (!activeQIds.has(acc.id)) {
        questions.push({
          id: acc.id,
          question: acc.question,
          currentAnswer: acc.answer,
          assumption: acc.assumption,
          status: 'rejected',
        });
      }
    }
  }

  const counts: Record<CoverageAcceptStatus, number> = {
    open: 0,
    answered: 0,
    accepted: 0,
    rejected: 0,
  };
  for (const r of requirements) counts[r.status] += 1;

  return { requirements, questions, counts };
}

function formatQuestionSnippetMarkdown(q: CoverageQuestionItem): string {
  const lines = [`### ${q.id}. ${q.question}`, ''];
  if (q.currentAnswer && !isPlaceholderBody(q.currentAnswer)) {
    lines.push(q.currentAnswer);
  } else {
    lines.push('_Open — no answer recorded yet._');
  }
  if (q.assumption) {
    lines.push('', `> Assumption: ${q.assumption}`);
  }
  return lines.join('\n');
}

function formatRequirementSnippetMarkdown(r: CoverageRequirementItem): string {
  return r.body && !isPlaceholderBody(r.body) ? r.body : '_Open — specification text pending._';
}

function CoverageMatrixCard({ coverage }: { coverage: PlanningCoverage }) {
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [expandedQs, setExpandedQs] = useState<Record<string, boolean>>({});

  const { requirements, questions } = coverage;
  if (!requirements.length && !questions.length) return null;

  const activeReq = requirements.find((r) => r.id === selectedReqId) ?? null;

  return (
    <section
      className="ap-cov-card"
      aria-label="Requirements coverage matrix"
      data-coverage-matrix=""
      data-feature="F104"
    >
      <div className="ap-cov-head">
        <span className="ap-cov-title">
          <Icon name="req" size={14} />
          <b>Coverage matrix</b>
        </span>
        <div className="ap-cov-legend" aria-label="Coverage status legend">
          <span>
            <i className="dot ok" aria-hidden="true" />
            accepted
          </span>
          <span>
            <i className="dot warn" aria-hidden="true" />
            answered
          </span>
          <span>
            <i className="dot ring" aria-hidden="true" />
            open
          </span>
          <span>
            <i className="dot bad" aria-hidden="true" />
            rejected
          </span>
        </div>
      </div>

      {requirements.length > 0 ? (
        <div className="ap-cov-sec">
          <div className="ap-cov-rgrid" role="list" aria-label="Requirements R-ID chips">
            {requirements.map((req) => {
              const meta = coverageToneMeta(req.status);
              const isOpen = activeReq?.id === req.id;
              return (
                <div key={req.id} role="listitem" className="ap-cov-ritem">
                  <button
                    type="button"
                    className={'ap-cov-rchip ' + req.status + (isOpen ? ' is-open' : '')}
                    data-req-chip={req.id}
                    data-accept-status={req.status}
                    aria-expanded={isOpen}
                    aria-label={`${req.id}${req.title ? ': ' + req.title : ''} (${meta.label})`}
                    title={req.title ? `${req.id}: ${req.title} (${meta.label})` : `${req.id} (${meta.label})`}
                    data-does={`Toggles requirement ${req.id} preview in the coverage matrix`}
                    data-feature="F104"
                    onClick={() => setSelectedReqId((cur) => (cur === req.id ? null : req.id))}
                  >
                    <span className={'dot ' + meta.dot} aria-hidden="true" />
                    <code className="ap-cov-rid">{req.id}</code>
                  </button>
                </div>
              );
            })}
          </div>
          {activeReq ? (
            <div className="ap-cov-rdetail" data-req-detail={activeReq.id}>
              <div className="ap-cov-rdetail-hd">
                <span className={'dot ' + coverageToneMeta(activeReq.status).dot} aria-hidden="true" />
                <code>{activeReq.id}</code>
                {activeReq.title ? <b>{activeReq.title}</b> : null}
                <span className="sp-fill" />
                <Pill tone={coverageToneMeta(activeReq.status).pill} label={coverageToneMeta(activeReq.status).label} />
              </div>
              <UiMarkdown text={formatRequirementSnippetMarkdown(activeReq)} />
            </div>
          ) : null}
        </div>
      ) : null}

      {questions.length > 0 ? (
        <div className="ap-cov-qlist" role="list" aria-label="Scope questions coverage">
          {questions.map((q) => {
            const meta = coverageToneMeta(q.status);
            const open = Boolean(expandedQs[q.id]);
            return (
              <article
                key={q.id}
                role="listitem"
                className={'ap-cov-qcard ' + q.status}
                data-matrix-question={q.id}
                data-accept-status={q.status}
              >
                <div className="ap-cov-qhead">
                  <span className={'dot ' + meta.dot} aria-hidden="true" />
                  <code className="ap-cov-qid">{q.id}</code>
                  <span className="ap-cov-qtitle">{q.question}</span>
                  <Pill tone={meta.pill} label={meta.label} />
                  <button
                    type="button"
                    className="ap-cov-qtoggle"
                    aria-expanded={open}
                    aria-label={`${open ? 'Hide' : 'Preview'} ${q.id} question and answer`}
                    data-does={`Toggles the question and current answer snippet inside ${q.id}`}
                    data-feature="F104"
                    onClick={() =>
                      setExpandedQs((prev) => ({
                        ...prev,
                        [q.id]: !prev[q.id],
                      }))
                    }
                  >
                    {open ? 'Hide' : 'Preview'}
                    <Icon name="chev" size={11} />
                  </button>
                </div>
                {open ? (
                  <div className="ap-cov-qbody" data-question-snippet={q.id}>
                    <UiMarkdown text={formatQuestionSnippetMarkdown(q)} />
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

const changedWords = (n: number) => n + (n === 1 ? ' changed answer' : ' changed answers');

function status(state: PlanningState, artifact: PlanningArtifact): ['mute' | 'warn' | 'ok', string] {
  const n = state.accepted[artifact]?.n;
  const kind = draftState(state, artifact);
  if (kind === 'missing') return ['mute', 'Not written'];
  if (kind === 'draft') return ['warn', 'Draft'];
  if (kind === 'accepted') return ['ok', 'Accepted r' + n];
  return ['warn', 'Draft changed since r' + n];
}

function Interview({
  text,
  edits,
  onAnswer,
}: {
  text: string;
  edits: PlanningState['edits'];
  onAnswer: (id: string, value: string, proposed: string) => void;
}) {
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
}: {
  project: LiveProject;
  chat: LiveChat;
  planning: LivePlanning;
  artifact: PlanningArtifact;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
}) {
  const talk = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const state = useSyncExternalStore(planning.subscribe, planning.state, planning.state);
  const navigate = useNavigate();
  useEffect(() => {
    void planning.load();
  }, [planning]);

  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const here = ARTIFACTS.find((a) => a.id === artifact)!;
  const brief: PlanningBrief = {
    idea: project.idea,
    domain: DOMAINS.find((d) => d.id === project.domain)?.name ?? null,
  };
  const busy = state.running || talk.run !== null;
  const ready = state.at === 'ready';
  const written = ARTIFACTS.filter((a) => state.drafts[a.id] || state.accepted[a.id]);
  const text = state.drafts[artifact]?.text ?? state.accepted[artifact]?.content;
  const [tone, words] = status(state, artifact);
  const kind = draftState(state, artifact);
  const changed = changedAnswers(state);
  const unsent = artifact === 'interview' && changed.length > 0;
  const accepted = state.accepted[artifact];

  const coverage = useMemo(
    () => parsePlanningCoverage({ drafts: state.drafts, accepted: state.accepted, edits: state.edits }),
    [state.drafts, state.accepted, state.edits],
  );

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
              onClick={() =>
                navigate(base + (a.id === 'spec' ? 'spec?artifact=spec' : a.id === 'interview' ? 'planning' : 'planning?artifact=' + a.id))
              }
            >
              {a.name}
            </button>
          ))}
          <FilesTab />
          <StagePartTab onClick={() => navigate(base + (artifact === 'spec' ? 'spec' : 'planning') + '?tab=part')} />
          <span className="sp-fill" />
          <Btn
            label="Export"
            sm
            icon="download"
            does="Opens the export: the accepted planning files and DESIGN.md as a zip of Markdown"
            feature="F521"
            onClick={() => navigate(base + 'spec/export')}
          />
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
            {state.at === 'loading' ? (
              <p className="ap-live-wait" role="status">
                Reading the planning files…
              </p>
            ) : state.at === 'failed' ? (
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
                </div>
                {text !== undefined ? (
                  <>
                    <div className="ap-live-actions">
                      {state.drafts[artifact] && kind !== 'accepted' ? (
                        <button
                          type="button"
                          className="sp-btn ink"
                          disabled={busy || unsent || state.accepting !== null}
                          data-does={'Accepts ' + here.file + ' exactly as shown and records it as ' + 'r' + ((accepted?.n ?? 0) + 1)}
                          data-feature="F432"
                          onClick={() => void planning.accept(artifact)}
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
                    <CoverageMatrixCard coverage={coverage} />
                    {busy ? (
                      <p className="ap-live-state" role="status">
                        {(talk.run?.agentName ?? 'The agent') + ' is working. Accept is possible when the run has ended.'}
                      </p>
                    ) : null}
                    {unsent ? (
                      <p className="ap-live-state">Your changed answers are not in the files yet. Update planning first, then accept.</p>
                    ) : null}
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
                      <p role="status">
                        {(talk.run?.agentName ?? 'The agent') + ' is writing the planning files. ' + here.file + ' appears here when it is written.'}
                      </p>
                    ) : written.length ? (
                      <>
                        <CoverageMatrixCard coverage={coverage} />
                        <p>{here.file} is not written yet.</p>
                        <div className="ap-live-actions">
                          <button
                            type="button"
                            className="sp-btn ink"
                            disabled={busy}
                            data-does={'Runs your agent to write ' + here.file + ' from the other planning files'}
                            data-feature="F411"
                            onClick={writeMissing}
                          >
                            Write {here.file}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p>
                          Planning writes an interview, a decision log, a pitch and a specification from your idea. They are drafts until you accept
                          them.
                        </p>
                        <h3>Your idea</h3>
                        <p className="ap-live-quote">{project.idea || 'No idea was recorded for this project.'}</p>
                        <div className="ap-live-actions">
                          <button
                            type="button"
                            className="sp-btn ink"
                            disabled={busy}
                            data-does="Runs your agent to write the four planning drafts; the run holds credits first"
                            data-feature="F411"
                            onClick={start}
                          >
                            Start planning
                          </button>
                          <Btn
                            label="Go to Design"
                            cls="ghost"
                            does="Opens the Design stage of this project, where your agent draws screens"
                            feature="F102"
                            onClick={() => navigate(base + 'design')}
                          />
                          <Btn
                            label="See the agents on this computer"
                            cls="ghost"
                            does="Opens Models and usage: the agents the engine found and the credits of this project"
                            feature="F111"
                            onClick={models}
                          />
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
