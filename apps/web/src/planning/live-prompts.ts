// The planning prompts of a live project (card OD-A7): everything Spekin asks the agent to write is
// here. The first line marks a planning run and says what was asked, so a chat can show those words
// instead of the whole prompt, and a reload knows the run is a planning run.

const MARK = '[spekin:planning:';

export const isPlanningPrompt = (text: string): boolean => text.startsWith(MARK);
/** A run that applies changed interview answers. */
export const isAnswersPrompt = (text: string): boolean => text.startsWith(MARK + 'answers]');

export interface PlanningBrief {
  idea: string;
  /** The domain chosen when the project was made, in S27's words. */
  domain?: string | null;
}

export interface ChangedAnswer {
  /** The question id in interview.md, for example "Q2". */
  id: string;
  question: string;
  answer: string;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const brief = ({ idea, domain }: PlanningBrief) => ['Domain: ' + (domain || 'not chosen'), '', 'The idea, in the words of the person who asked:', '"""', idea || 'No idea was recorded.', '"""'];

const FILES = [
  'The four files, in the root of the project folder:',
  '',
  '1. interview.md: the planning interview. A title "# Interview", one short paragraph, then 5 to 8 questions that decide the scope. Each question is exactly:',
  '## Q1. <the question>',
  'Answer: <the answer you propose>',
  'Assumption: <what you assumed to propose it>',
  '',
  '2. decisions.md: the decision log. A title "# Decision log", then one block per decision: "## D-001: <title>", then lines "Decision:", "Why:", "Rejected:" and "From: <question ids>".',
  '',
  '3. pitch.md: the Simple pitch, one page. A title "# Pitch", then "## Problem", "## For whom", "## Outcome", "## Smallest version", "## Not now" and "## Risks".',
  '',
  '4. spec.md: the specification. A title "# Specification", then "## Requirements" with one block per requirement: "### R-001: <title>", the requirement as one testable sentence, and acceptance criteria as a list.',
];

const RULES = [
  'Rules:',
  '- Write only these four Markdown files. Do not draw screens, write HTML or write code.',
  '- Do not ask questions back: propose an answer and say what you assumed.',
  '- Use plain Markdown, without HTML.',
  '- Question, decision and requirement ids are stable: never renumber or reuse one. A new item takes the next free number; a dropped one is removed.',
  '- Everything you write is a draft. Never call anything accepted or approved: only a person accepts.',
  '- End with two sentences saying what you wrote and what to check first.',
];

export function startPrompt(project: PlanningBrief): string {
  return [
    MARK + 'start] Start planning',
    '',
    'Spekin planning. Plan this product and write the planning artifacts as files.',
    '',
    ...brief(project),
    '',
    ...FILES,
    '',
    ...RULES,
  ].join('\n');
}

export function revisePrompt({ answers, ...project }: PlanningBrief & { answers: ChangedAnswer[] }): string {
  const count = answers.length + (answers.length === 1 ? ' changed answer' : ' changed answers');
  return [
    MARK + 'answers] Update planning with ' + count,
    '',
    'Spekin planning. The person changed answers of the interview. Read interview.md, decisions.md, pitch.md and spec.md, then update all four so that they follow from the new answers.',
    '',
    'Changed answers (use these exactly; they are the decisions of the person):',
    ...answers.map((a) => '- ' + a.id + ': ' + oneLine(a.answer)),
    '',
    'The questions they answer:',
    ...answers.map((a) => '- ' + a.id + ' asks: ' + oneLine(a.question)),
    '',
    ...brief(project),
    '',
    ...FILES,
    '',
    ...RULES,
  ].join('\n');
}

const REQUEST = 'The request, in the words of the person:';
const REQUEST_END = 'End of the request.';

export function changePrompt(request: string, project: PlanningBrief): string {
  return [
    MARK + 'change] Change planning',
    '',
    'Spekin planning. Change the planning artifacts (interview.md, decisions.md, pitch.md, spec.md) as asked, keeping all four consistent. Write any that is missing.',
    '',
    REQUEST,
    request.trim(),
    REQUEST_END,
    '',
    ...brief(project),
    '',
    ...FILES,
    '',
    ...RULES,
  ].join('\n');
}

/** What a chat shows for a message: what was asked, not the whole planning prompt. */
export function promptLabel(text: string): string {
  if (!isPlanningPrompt(text)) return text;
  const first = text.split('\n', 1)[0]!;
  if (first.startsWith(MARK + 'change]')) {
    const from = text.indexOf(REQUEST + '\n');
    const to = text.indexOf('\n' + REQUEST_END, from);
    if (from >= 0 && to > from) return text.slice(from + REQUEST.length + 1, to);
  }
  return first.slice(first.indexOf(']') + 1).trim();
}

export interface InterviewQuestion {
  id: string;
  question: string;
  answer: string;
  assumption: string;
}

const QUESTION = /^##\s+(Q\d+)\s*[.:)\-]?\s*(.*)$/;
const LABEL = /^\s*(?:[-*]\s+)?(?:\*\*|__)?(Answer|Assumption)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i;

/**
 * interview.md as questions to edit. No questions when the file has another shape. `rest` is every
 * line that is not the introduction or part of a question, so the screen can show the whole file.
 */
export function parseInterview(markdown: string): { intro: string; questions: InterviewQuestion[]; rest: string } {
  const intro: string[] = [];
  const rest: string[] = [];
  const questions: InterviewQuestion[] = [];
  let current: { id: string; heading: string; question: string; lines: string[]; other: string[]; answer: string[]; assumption: string[]; into: 'answer' | 'assumption' | null } | null = null;
  let seen = false;
  const close = () => {
    if (!current) return;
    const answer = current.answer.join('\n').trim();
    if (answer) {
      questions.push({ id: current.id, question: current.question, answer, assumption: current.assumption.join('\n').trim() });
      rest.push(...current.other);
    } else rest.push(current.heading, ...current.lines);
    current = null;
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = QUESTION.exec(line);
    if (heading) {
      close();
      current = { id: heading[1]!, heading: line, question: heading[2]!.trim(), lines: [], other: [], answer: [], assumption: [], into: null };
      seen = true;
      continue;
    }
    if (current && /^#{1,6}\s/.test(line)) close();
    if (!current) {
      (seen ? rest : intro).push(line);
      continue;
    }
    current.lines.push(line);
    const label = LABEL.exec(line);
    if (label) {
      current.into = label[1]!.toLowerCase() as 'answer' | 'assumption';
      current[current.into].push(label[2]!);
    } else if (current.into) current[current.into].push(line);
    else if (line.trim()) current.other.push(line);
  }
  close();
  return { intro: intro.join('\n').trim(), questions, rest: rest.join('\n').trim() };
}
