import type { KeyboardEvent } from 'react';

/** Makes a clickable row or canvas item reachable by keyboard: focusable, and Enter or Space clicks it (audit F-22). */
export function keyClick(onClick: (() => void) | undefined, label?: string) {
  if (!onClick) return {};
  return {
    role: 'button' as const,
    tabIndex: 0,
    ...(label ? { 'aria-label': label } : {}),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onClick();
    },
  };
}
