import { createContext, useContext } from 'react';

/** What the signed-in person may see (item 92): everything, or the sample projects only. */
export type Scope = 'full' | 'samples';

/** The session's scope, from /__spekin/me (SessionGate). Sample mode and this computer are 'full'. */
export const ScopeContext = createContext<Scope>('full');

export function useScope(): Scope {
  return useContext(ScopeContext);
}

/** What a samples-only person sees instead of a write action's 403 (item 92): nothing is sent. */
export const SAMPLES_READ_ONLY = 'Sample projects are read-only';
