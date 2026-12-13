import { useEffect, useState, type FormEvent } from 'react';
import { NavMark } from '../shell/NavMark';
import { Field } from './GateScreen';

// S76 Set a password (item 92 follow-up, owner 13 Dec 2026). The owner makes a one-time link for a Samples only
// person in People and access (S62); this page spends it once. The token sits after # so no server logs it, and the
// page drops it from the address as soon as it is read. The password then signs in from any browser with the
// e-mail, in the Code field, sample projects only (crates/spekin-core/src/people.rs). Shown outside the sign-in
// gate: the person is not signed in yet.

export type SetAnswer = { ok: true; email: string } | { ok: false; message: string };
export type SetSubmit = (b: { token: string; password: string }) => Promise<SetAnswer>;

/** The live gate route: 200 { email }, 404 not valid, 410 used or expired, 422 too weak. */
export async function liveSetPassword(b: { token: string; password: string }): Promise<SetAnswer> {
  try {
    const r = await fetch('/__spekin/set-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const body = (await r.json().catch(() => ({}))) as { email?: string; message?: string };
    if (r.ok && typeof body.email === 'string') return { ok: true, email: body.email };
    return { ok: false, message: body.message ?? 'Spekin’s server is not answering. Try again in a moment.' };
  } catch {
    return { ok: false, message: 'Spekin’s server is not answering. Try again in a moment.' };
  }
}

/** The sample: any link works once, for the sample's Samples only person. */
export function sampleSetPassword(): SetSubmit {
  let used = false;
  return async ({ password }) => {
    await new Promise((r) => setTimeout(r, 300));
    if (used) return { ok: false, message: 'This link was used already or has expired. Ask the owner for a new one.' };
    if (password.length < 16) return { ok: false, message: 'Use 16 or more characters, or 10 or more with three of: lower case, upper case, digit, symbol.' };
    used = true;
    return { ok: true, email: 'review@meranti.example' };
  };
}

/** The token from #t=…, read once; the address keeps only the path afterwards. */
function takeToken(): string {
  const m = /(?:^#|&)t=([A-Za-z0-9_-]+)/.exec(window.location.hash);
  if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  return m?.[1] ?? '';
}

export function SetPasswordScreen({ submit, host }: { submit: SetSubmit; host: string }) {
  const [token] = useState(takeToken);
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [focus, setFocus] = useState<'pw' | 'again' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (!token) setError('This link is not valid. Ask the owner for a new one.');
  }, [token]);
  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !token) return;
    if (pw !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    const a = await submit({ token, password: pw });
    setBusy(false);
    if (a.ok) {
      setPw('');
      setAgain('');
      setDone(a.email);
    } else setError(a.message);
  };
  const card = done ? (
    <div className="rea-gcard" data-feature="F684" role="status">
      <div>
        <h2>Password set</h2>
        <p className="gpa-sub">For {done}. Sign in with your e-mail and this password in the Code field, from any browser. The link is spent.</p>
      </div>
      <a className="sp-btn ink" href="/" data-does="Opens the sign-in page" data-feature="F684">
        Sign in
      </a>
    </div>
  ) : (
    <form className="rea-gcard" data-feature="F684" onSubmit={(e) => void go(e)} noValidate>
      <div>
        <h2>Set a password</h2>
        <p className="gpa-sub">For a Samples only test account. This link works once, for 30 minutes.</p>
      </div>
      <Field
        label="New password"
        type="password"
        auto="new-password"
        secret
        value={pw}
        placeholder="at least 16 characters"
        focus={focus === 'pw'}
        hint="16 or more characters, or 10 or more with three of: lower case, upper case, digit, symbol."
        onChange={(v) => {
          setPw(v);
          if (error && token) setError('');
        }}
        onFocus={() => setFocus('pw')}
        onBlur={() => setFocus(null)}
      />
      <Field
        label="Again"
        type="password"
        auto="new-password"
        secret
        value={again}
        placeholder="the same password"
        focus={focus === 'again'}
        error={error}
        onChange={(v) => {
          setAgain(v);
          if (error && token) setError('');
        }}
        onFocus={() => setFocus('again')}
        onBlur={() => setFocus(null)}
      />
      <button type="submit" className="sp-btn ink" aria-busy={busy || undefined} data-does="Sets the password on the server and spends the link; the password then signs in from any browser, sample projects only" data-feature="F684">
        {busy ? (
          <>
            <span className="rea-spin" aria-hidden="true" />
            Setting…
          </>
        ) : (
          'Set password'
        )}
      </button>
      <p className="gpa-fine">Then sign in with your e-mail and this password in the Code field. Link used or expired? Ask the owner for a new one.</p>
    </form>
  );
  return (
    <div className="ap-root" data-screen="S76">
      <div className="gpa-pub">
        <header className="gpa-ph">
          <NavMark feature="F541" />
          <b className="gpa-brand">Spekin</b>
          <span className="gpa-route">{host}/set-password</span>
          <span className="sp-fill" />
        </header>
        <div className="gpa-pb">
          <div className="gpa-hero">
            <h1>Set a password</h1>
            <p>The owner of this Spekin made you a one-time link for a test account that opens the sample projects only.</p>
          </div>
          {card}
        </div>
      </div>
    </div>
  );
}
