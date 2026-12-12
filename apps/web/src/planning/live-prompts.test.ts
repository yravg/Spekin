// The planning prompts of a live project (card OD-A7).
import { describe, expect, it } from 'vitest';
import { changePrompt, isPlanningPrompt, parseInterview, promptLabel, revisePrompt, startPrompt } from './live-prompts';

const idea = 'Track steel tonnage against budget for every package, weekly.';

describe('planning prompts (OD-A7)', () => {
  it('starts from the idea and the domain and asks for the four Markdown files', () => {
    const prompt = startPrompt({ idea, domain: 'Project control' });
    expect(prompt).toContain(idea);
    expect(prompt).toContain('Project control');
    for (const file of ['interview.md', 'decisions.md', 'pitch.md', 'spec.md']) expect(prompt).toContain(file);
    expect(prompt).toContain('R-001');
    expect(prompt).toMatch(/only a person accepts/i);
    expect(isPlanningPrompt(prompt)).toBe(true);
    expect(isPlanningPrompt('Draw a dashboard')).toBe(false);
    expect(promptLabel(prompt)).toBe('Start planning');
  });

  it('says there is no domain instead of inventing one', () => {
    expect(startPrompt({ idea, domain: null })).toContain('Domain: not chosen');
  });

  it('sends the changed answers, one line each, and keeps the requirement ids', () => {
    const prompt = revisePrompt({ idea, answers: [{ id: 'Q1', question: 'Who is it for?', answer: 'The yard\nplanner' }] });
    expect(prompt).toContain('- Q1: The yard planner');
    expect(prompt).toContain('Who is it for?');
    expect(prompt).toMatch(/never renumber/i);
    expect(isPlanningPrompt(prompt)).toBe(true);
    expect(promptLabel(prompt)).toBe('Update planning with 1 changed answer');
    const two = revisePrompt({ idea, answers: [1, 2].map((n) => ({ id: 'Q' + n, question: 'q', answer: 'a' })) });
    expect(promptLabel(two)).toBe('Update planning with 2 changed answers');
  });

  it('wraps a typed change so the chat shows the words that were typed', () => {
    const prompt = changePrompt('Make the pitch shorter.\nOne page.', { idea });
    expect(isPlanningPrompt(prompt)).toBe(true);
    expect(promptLabel(prompt)).toBe('Make the pitch shorter.\nOne page.');
    expect(promptLabel('Draw a dashboard')).toBe('Draw a dashboard');
  });
});

describe('reading interview.md (OD-A7)', () => {
  const md = [
    '# Interview',
    '',
    'Proposed answers to check.',
    '',
    '## Q1. Who is it for?',
    'Answer: The yard planner.',
    'Assumption: One planner per yard.',
    '',
    '## Q2: What is weekly?',
    '**Answer:** A Friday review,',
    'with the cost team.',
    '',
    '**Assumption:** Weeks close on Friday.',
  ].join('\n');

  it('splits the questions with their proposed answers and assumptions', () => {
    const read = parseInterview(md);
    expect(read.intro).toBe('# Interview\n\nProposed answers to check.');
    expect(read.questions).toEqual([
      { id: 'Q1', question: 'Who is it for?', answer: 'The yard planner.', assumption: 'One planner per yard.' },
      { id: 'Q2', question: 'What is weekly?', answer: 'A Friday review,\nwith the cost team.', assumption: 'Weeks close on Friday.' },
    ]);
  });

  it('keeps every other line, so nothing is accepted unseen', () => {
    const read = parseInterview(['## Q1. Who?', 'A note first.', 'Answer: Me.', '', '## Q2. No answer yet', 'Still open.', '', '## Open points', '- the budget sheet', '', '## Q3. When?', 'Answer: Friday.', '### Detail', 'After lunch.'].join('\n'));
    expect(read.questions.map((q) => q.id)).toEqual(['Q1', 'Q3']);
    expect(read.rest).toBe(['A note first.', '## Q2. No answer yet', 'Still open.', '', '## Open points', '- the budget sheet', '', '### Detail', 'After lunch.'].join('\n'));
    expect(parseInterview('# Interview\n\n## Q1. Who?\nAnswer: Me.\n').rest).toBe('');
  });

  it('gives no questions for a file in another shape, so it is shown as it is', () => {
    expect(parseInterview('# Notes\n\n- one').questions).toEqual([]);
    expect(parseInterview('## Q1. No answer line\ntext').questions).toEqual([]);
  });
});
