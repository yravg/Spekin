import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { GateScreen, liveSignIn } from './GateScreen';
import { ScopeContext, type Scope } from './scope';

// S62 in live mode: a device that is not signed in sees the sign-in gate on any address, and a device the
// owner signs out (new code, pause, remove) lands back here with the signed-out banner. The web gate
// (gateway/tailnet-gate.ts) answers /__spekin/me; this computer is always signed in as the owner. With no
// gate in front (the sample, a plain dev server), /__spekin/me is missing and nothing is gated.

type Me = { signedIn: boolean; reason: string | null; scope: Scope };

export async function readMe(): Promise<Me> {
  try {
    const r = await fetch('/__spekin/me', { cache: 'no-store' });
    if (!r.ok) return { signedIn: true, reason: null, scope: 'full' };
    const b = (await r.json()) as Partial<Me>;
    // Only "samples" narrows; the gate itself refuses what the scope does not allow.
    return { signedIn: b.signedIn !== false, reason: b.reason ?? null, scope: b.scope === 'samples' ? 'samples' : 'full' };
  } catch {
    return { signedIn: true, reason: null, scope: 'full' };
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
    const check = () => void readMe().then((m) => live && setMe(m));
    check();
    const stop = watchSignedOut((reason) => live && setMe({ signedIn: false, reason, scope: 'full' }));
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
  if (me === null) return null;
  if (me.signedIn)
    return (
      <ScopeContext.Provider value={me.scope}>
        <Outlet />
      </ScopeContext.Provider>
    );
  return <GateScreen submit={liveSignIn} host={window.location.host} reason={me.reason} onIn={() => window.location.reload()} />;
}
