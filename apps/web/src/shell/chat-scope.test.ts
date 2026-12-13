// Audit F-16: each stage's chat shows its own talk.
import { describe, expect, it } from 'vitest';
import type { ChatTurn } from '../data/chat';
import { startPrompt } from '../planning/live-prompts';
import { scopeTurns } from './chat-scope';

const t = (id: string, role: ChatTurn['role'], text: string): ChatTurn => ({ id, role, text, steps: [] });
const turns = [
  t('1', 'user', startPrompt({ idea: 'A handover log', domain: 'control' })),
  t('2', 'assistant', 'Wrote interview.md'),
  t('3', 'user', 'A handover list screen'),
  t('4', 'assistant', 'Drew index.html'),
];

describe('stage-scoped chat (audit F-16)', () => {
  it('Planning shows the planning runs and their replies only', () => {
    expect(scopeTurns(turns, 'planning').map((x) => x.id)).toEqual(['1', '2']);
  });
  it('Design never repeats the Planning turns', () => {
    expect(scopeTurns(turns, 'design').map((x) => x.id)).toEqual(['3', '4']);
  });
});
