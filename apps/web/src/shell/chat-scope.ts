import type { ChatTurn } from '../data/chat';
import { isPlanningPrompt } from '../planning/live-prompts';

// Audit F-16 (owner, 13 Dec 2026): each stage's chat shows its own talk. A project keeps one conversation with the
// engine; Planning's messages carry the [spekin:planning:…] mark, and a reply belongs to the message before it.

export type ChatScope = 'planning' | 'design';

export function scopeTurns(turns: ChatTurn[], scope: ChatScope): ChatTurn[] {
  let owner: ChatScope = 'design';
  return turns.filter((turn) => {
    if (turn.role === 'user') owner = isPlanningPrompt(turn.text) ? 'planning' : 'design';
    return owner === scope;
  });
}
