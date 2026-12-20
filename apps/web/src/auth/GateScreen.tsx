import { useState, type FormEvent } from 'react';
import { NavMark } from '../shell/NavMark';
import { Icon } from '../ui/Icon';
import { useLayoutTier } from '../mobile/layoutTier';

// S62 Sign-in gate (approved 13 Dec 2026; audit F-18, F-23, F-17), styled as S02. People sign in with their
// e-mail and the personal code the owner gave them (Clausarium's people and access). No password to make, no
// unlock link, no terminal step. A wrong code never gets in, and an unknown e-mail gets the same message.
// In live mode the web gate (gateway/tailnet-gate.ts) carries the form to the Rust server; in sample mode
// (/sign-in) the sample person's code is the only right one.

export const GATE_SAMPLE = { email: 'rina@meranti.example', code: 'abcde-fghjk-mnpqr-stuvw', host: 'spekin.example' };

export type GateAnswer = { ok: true } | { ok: false; message: string };
export type GateSubmit = (b: { email: string; code: string; stay: boolean }) => Promise<GateAnswer>;

/** What the live gate says to a sign-in. */
export async function liveSignIn(b: { email: string; code: string; stay: boolean }): Promise<GateAnswer> {
  try {
    const r = await fetch('/__spekin/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    if (r.ok) return { ok: true };
    const body = (await r.json().catch(() => ({}))) as { message?: string; tries_left?: number; error?: string };
    if (body.error === 'mismatch' && typeof body.tries_left === 'number')
      return { ok: false, message: `That e-mail and code do not match. ${body.tries_left} ${body.tries_left === 1 ? 'try' : 'tries'} left, then wait 15 minutes.` };
    return { ok: false, message: body.message ?? 'Spekin’s server is not answering. Try again in a moment.' };
  } catch {
    return { ok: false, message: 'Spekin’s server is not answering. Try again in a moment.' };
  }
}

/** The sample: only the sample person's code signs in; tries count down as the server's do. */
export function sampleSignIn(wait = 900): GateSubmit {
  let left = 5;
  return async (b) => {
    // As long as a real round trip, so "Signing in…" is seen.
    await new Promise((r) => setTimeout(r, wait));
    if (b.email.trim().toLowerCase() === GATE_SAMPLE.email && b.code.trim() === GATE_SAMPLE.code) return { ok: true };
    left = Math.max(0, left - 1);
    return left
      ? { ok: false, message: `That e-mail and code do not match. ${left} ${left === 1 ? 'try' : 'tries'} left, then wait 15 minutes.` }
      : { ok: false, message: 'Too many wrong tries for this e-mail. Wait 15 minutes, or ask the owner for a new code.' };
  };
}

const masked = (code: string) => code.replace(/[^-]/g, '•');
/** After a wrong try the first two groups show, so a typo can be seen; never the whole code (S62 "wrong"). */
const half = (code: string) => (code.length > 12 ? code.slice(0, 12) + '…' : masked(code));

export function Field(props: { label: string; value: string; placeholder: string; secret?: boolean; error?: string; hint?: string; focus?: boolean; onChange: (v: string) => void; onFocus: () => void; onBlur: () => void; type: string; auto: string }) {
  const { label, value, placeholder, secret, error, hint, focus, onChange, onFocus, onBlur, type, auto } = props;
  const id = 'rea-' + label.toLowerCase().replace(/[^a-z]/g, '');
  return (
    <label className="gpa-fl">
      <span className="l">{label}</span>
      <span className={'gpa-in ap-ta-wrap' + (focus && !error ? ' focus' : '') + (error ? ' rea-err' : '')}>
        {value ? <span>{secret ? (error ? half(value) : masked(value)) : value}</span> : <span className="ph">{placeholder}</span>}
        <input
          id={id}
          className="ap-gpa-input"
          type={type}
          autoComplete={auto}
          autoCapitalize="none"
          spellCheck={false}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? id + '-hint' : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
        />
      </span>
      {error ? (
        <span className="gpa-hint err" id={id + '-hint'} role="alert">
          <Icon name="alert" size={14} />
          <span>{error}</span>
        </span>
      ) : hint ? (
        <span className="gpa-hint" id={id + '-hint'}>
          {hint}
        </span>
      ) : null}
    </label>
  );
}

/** Why the owner ended a session, as the gate reports it. */
const SIGNED_OUT = new Set(['code', 'paused', 'removed']);

export function GateScreen(props: { submit: GateSubmit; host: string; reason?: string | null; onIn: () => void; initialEmail?: string }) {
  const { submit, host, reason, onIn } = props;
  const tier = useLayoutTier();
  const [email, setEmail] = useState(props.initialEmail ?? '');
  const [code, setCode] = useState('');
  const [stay, setStay] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [focus, setFocus] = useState<'email' | 'code' | null>(null);

  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    const a = await submit({ email, code, stay });
    setBusy(false);
    if (a.ok) onIn();
    else setError(a.message);
  };

  const card = (
    <form className="rea-gcard" data-feature="F654" onSubmit={(e) => void go(e)} noValidate>
      <div>
        <h2>Sign in</h2>
        <p className="gpa-sub">E-mail and code. No password to make, no link to open.</p>
      </div>
      {reason === 'self' ? (
        <div className="gpa-nw gpa-bn" data-feature="F656" role="status">
          <Icon name="lock" size={16} />
          <p>
            <b>You signed out.</b> Enter your e-mail and code to sign back in.
          </p>
        </div>
      ) : reason && SIGNED_OUT.has(reason) ? (
        <div className="gpa-nw gpa-bn warn" data-feature="F656" role="status">
          <Icon name="lock" size={16} />
          <p>
            <b>You were signed out.</b> The owner changed your code or paused your access. Ask the owner if you need back in.
          </p>
        </div>
      ) : null}
      <Field label="E-mail" type="email" auto="username" value={email} placeholder="name@company.com" focus={focus === 'email' || (!focus && !error)} onChange={setEmail} onFocus={() => setFocus('email')} onBlur={() => setFocus(null)} />
      <Field
        label="Code"
        type="password"
        auto="current-password"
        secret
        value={code}
        placeholder="xxxxx-xxxxx-xxxxx-xxxxx"
        focus={focus === 'code'}
        error={error}
        hint="Four groups of five letters and digits. Paste it whole."
        onChange={(v) => {
          setCode(v);
          if (error) setError('');
        }}
        onFocus={() => setFocus('code')}
        onBlur={() => setFocus(null)}
      />
      <label className={'rea-ck' + (stay ? '' : ' off')}>
        <input className="ap-vh" type="checkbox" checked={stay} onChange={(e) => setStay(e.target.checked)} />
        <span className="bx">{stay ? <Icon name="check" size={12} stroke={2.5} /> : null}</span>
        Stay signed in on this device for 30 days
      </label>
      <button type="submit" className="sp-btn ink" aria-busy={busy || undefined} data-does="Checks the e-mail and code on the server; a match opens Spekin, anything else stays here with the same message" data-feature="F655">
        {busy ? (
          <>
            <span className="rea-spin" aria-hidden="true" />
            Signing in…
          </>
        ) : (
          'Sign in'
        )}
      </button>
      <p className="gpa-fine">Lost your code? Ask the owner for a new one. The old code stops working at once.</p>
    </form>
  );

  if (tier === 'phone')
    return (
      <div className="ap-root" data-screen="S62" data-tier="phone">
        <div className="sp-app mod-dsc ap-t01 ap-s62">
          <div className="rea-pgate">
            <div className="rea-pgh">
              <NavMark feature="F541" touch />
              <b className="gpa-brand">Spekin</b>
            </div>
            <h1>Sign in to this Spekin</h1>
            {card}
          </div>
        </div>
      </div>
    );
  return (
    <div className="ap-root" data-screen="S62">
      <div className="gpa-pub">
        <header className="gpa-ph">
          <NavMark feature="F541" />
          <b className="gpa-brand">Spekin</b>
          <span className="gpa-route">{host}</span>
          <span className="sp-fill" />
        </header>
        <div className="gpa-pb">
          <div className="gpa-hero">
            <h1>Sign in to this Spekin</h1>
            <p>This Spekin belongs to its owner. Only people the owner has added can sign in, each with their own e-mail and code.</p>
            <ol className="gpa-steps">
              <li>
                <i>1</i>
                <span>
                  <b>Your e-mail</b>, the one the owner added.
                </span>
              </li>
              <li>
                <i>2</i>
                <span>
                  <b>Your code</b>, which the owner gave you once. It is yours alone.
                </span>
              </li>
              <li>
                <i>3</i>
                <span>
                  <b>Stay signed in</b> on this device for 30 days, or sign out any time.
                </span>
              </li>
            </ol>
          </div>
          {card}
        </div>
      </div>
    </div>
  );
}
