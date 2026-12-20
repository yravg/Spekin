import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet } from 'react-router';
import { GateScreen, liveSignIn } from './GateScreen';
import { ScopeContext, SessionContext, type Scope, type SessionInfo } from './scope';

// S62 in live mode: a device that is not signed in sees the sign-in gate on any address, and a device the
// owner signs out (new code, pause, remove) or that signs itself out lands back here with the signed-out banner.
// The web gate (gateway/tailnet-gate.ts) answers /__spekin/me and /__spekin/sign-out; this computer is always
// signed in as the owner. With no gate in front (the sample, a plain dev server), /__spekin/me is missing and
// nothing is gated.

export type Me = { local: boolean; signedIn: boolean; email: string | null; reason: string | null; scope: Scope };

export async function readMe(): Promise<Me> {
  try {
    const r = await fetch('/__spekin/me', { cache: 'no-store' });
    if (!r.ok) return { local: true, signedIn: true, email: null, reason: null, scope: 'full' };
    const b = (await r.json()) as Partial<Me>;
    // Only "samples" narrows; the gate itself refuses what the scope does not allow.
    return {
      local: b.local === true,
      signedIn: b.signedIn !== false,
      email: typeof b.email === 'string' && b.email.trim() ? b.email : null,
      reason: b.reason ?? null,
      scope: b.scope === 'samples' ? 'samples' : 'full',
    };
  } catch {
    return { local: true, signedIn: true, email: null, reason: null, scope: 'full' };
  }
}

/** Signs out this device via the tailnet gate (clears the session cookie and revokes the server token). */
export async function liveSignOut(): Promise<void> {
  try {
    await fetch('/__spekin/sign-out', { method: 'POST', cache: 'no-store' });
  } catch {
    // Even if the network is down, the UI drops back to the sign-in screen.
  }
}

/** Notices an answer that says this device was signed out, from any request the page makes. */
function watchSignedOut(onOut: (reason: string) => void): () => void {
  const real = window.fetch;
  const watched: typeof fetch = async (...args) => {
    const r = await real(...args);
    if (r.status === 401 && r.headers.get('content-type')?.includes('application/json')) {
      void r
        .clone()
        .json()
        .then((b: { error?: string; reason?: string }) => {
          if (b.error === 'signed_out') onOut(b.reason ?? 'signed_out');
        })
        .catch(() => undefined);
    }
    return r;
  };
  window.fetch = watched;
  return () => {
    if (window.fetch === watched) window.fetch = real;
  };
}

export function SessionGate() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      void readMe().then(
        (m) => live && setMe((prev) => (!m.signedIn && !m.reason && prev?.reason === 'self' ? { ...m, reason: 'self' } : m)),
      );
    check();
    const stop = watchSignedOut((reason) => live && setMe({ local: false, signedIn: false, email: null, reason, scope: 'full' }));
    window.addEventListener('focus', check);
    // An idle open tab learns within half a minute that the owner signed it out.
    const poll = window.setInterval(() => document.visibilityState === 'visible' && check(), 30_000);
    return () => {
      live = false;
      window.clearInterval(poll);
      stop();
      window.removeEventListener('focus', check);
    };
  }, []);

  const signOut = useCallback(async () => {
    await liveSignOut();
    setMe({ local: false, signedIn: false, email: null, reason: 'self', scope: 'full' });
  }, []);

  const session = useMemo<SessionInfo>(
    () => ({
      local: me?.local ?? true,
      signedIn: me?.signedIn ?? true,
      email: me?.email ?? null,
      scope: me?.scope ?? 'full',
      signOut,
    }),
    [me?.local, me?.signedIn, me?.email, me?.scope, signOut],
  );

  if (me === null) return null;
  if (me.signedIn)
    return (
      <SessionContext.Provider value={session}>
        <ScopeContext.Provider value={me.scope}>
          <Outlet />
        </ScopeContext.Provider>
      </SessionContext.Provider>
    );
  return <GateScreen submit={liveSignIn} host={window.location.host} reason={me.reason} onIn={() => window.location.reload()} />;
}
