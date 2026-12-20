import { createContext, useContext } from 'react';

/** What the signed-in person may see (item 92): everything, or the sample projects only. */
export type Scope = 'full' | 'samples';

/** The session's scope, from /__spekin/me (SessionGate). Sample mode and this computer are 'full'. */
export const ScopeContext = createContext<Scope>('full');

export function useScope(): Scope {
  return useContext(ScopeContext);
}

/** Remote session state from /__spekin/me (SessionGate). Local computer and sample mode have local: true. */
export type SessionInfo = {
  local: boolean;
  signedIn: boolean;
  email: string | null;
  scope: Scope;
  signOut: () => Promise<void>;
};

export const DEFAULT_SESSION: SessionInfo = {
  local: true,
  signedIn: true,
  email: null,
  scope: 'full',
  signOut: async () => undefined,
};

export const SessionContext = createContext<SessionInfo>(DEFAULT_SESSION);

export function useSession(): SessionInfo {
  return useContext(SessionContext);
}

/** What a samples-only person sees instead of a write action's 403 (item 92): nothing is sent. */
export const SAMPLES_READ_ONLY = 'Sample projects are read-only';
