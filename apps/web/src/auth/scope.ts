import { createContext, useContext } from 'react';

/** What the signed-in person may see (item 92): everything, or the sample projects only. */
export type Scope = 'full' | 'samples';

/** The session's scope, from /__spekin/me (SessionGate). Sample mode and this computer are 'full'. */
export const ScopeContext = createContext<Scope>('full');

export function useScope(): Scope {
  return useContext(ScopeContext);
}
