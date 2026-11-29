import type { ChatState, LiveChat } from '../data/chat';
import { spekinLabel } from '../style/style-prompts';

// The project has one conversation, so the Design frames chat also holds what Spekin asked while
// learning a style or planning (cards OD-A5 and OD-A7). That chat draws a turn's text as it is:
// here it gets the words that were asked, not the whole prompt.

export function spokenChat(chat: LiveChat): LiveChat {
  let from: ChatState | null = null;
  let shown: ChatState;
  return {
    ...chat,
    state() {
      const now = chat.state();
      if (now !== from) {
        from = now;
        shown = { ...now, turns: now.turns.map((t) => (t.role === 'user' ? { ...t, text: spekinLabel(t.text) } : t)) };
      }
      return shown;
    },
    // "Send again" hands back the words shown: the run needs the prompt they stand for.
    send(text, options) {
      const { problem, turns } = chat.state();
      const last = [...turns].reverse().find((t) => t.role === 'user')?.text;
      return chat.send(problem && last && spekinLabel(last) === text ? last : text, options);
    },
  };
}
