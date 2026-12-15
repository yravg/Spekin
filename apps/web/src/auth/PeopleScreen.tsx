import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import type { PersonView } from '@spekin/contracts';
import { sampleData, type PillTone } from '../data/source';
import { NavMark } from '../shell/NavMark';
import { Btn, IconBtn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { ScreenChip, copyText } from '../workspace/ScreenChip';

// S62 People and access (approved 13 Dec 2026): the owner's list of who may sign in from another device,
// with Clausarium's actions: add, new code, pause, remove. Codes show once and are stored as a hash by the
// Rust server (crates/spekin-server/src/people.rs). Spekin sends no e-mail and makes no unlock link.
// Only this computer reaches /api/people: the web gate refuses it from any other device.
// Item 92: each person has an access scope, chosen when adding: Full, or Samples only (read-only, the two
// sample projects; the gate in apps/web/gateway/tailnet-gate.ts enforces it).

/** What a person may see: everything but this page, or the sample projects only, read-only. */
export type PersonScope = 'full' | 'samples';

/** One drawn row: who, access, last sign-in, status pill, owner or not. */
export type PersonRow = { email: string; last: string; tone: PillTone; status: string; scope: PersonScope; owner?: boolean; paused?: boolean; password?: boolean };

/** A one-time set-password link (S76, item 92 follow-up): the full address when the server knows it, else the path. */
export type SetupLink = { ok: true; email: string; link: string; full: boolean } | { ok: false; message: string };

export type PeopleSource = {
  list: () => Promise<PersonRow[]>;
  add: (email: string, scope: PersonScope) => Promise<{ ok: true; code: string; email: string; scope: PersonScope } | { ok: false; message: string }>;
  renew: (email: string) => Promise<{ ok: true; code: string; email: string } | { ok: false; message: string }>;
  pause: (email: string, paused: boolean) => Promise<{ ok: true } | { ok: false; message: string }>;
  remove: (email: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  /** Samples only people: a one-time link that sets a password (S76), and removing that password. */
  setup: (email: string) => Promise<SetupLink>;
  clearPassword: (email: string) => Promise<{ ok: true } | { ok: false; message: string }>;
};

const OWNER: PersonRow = { email: 'You (owner)', last: 'This computer · now', tone: 'ok', status: 'Owner', scope: 'full', owner: true };

const when = (secs: number) =>
  new Date(secs * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const day = (secs: number) => new Date(secs * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** A server row as S62 draws it. */
export function rowOf(p: PersonView, now: number): PersonRow {
  // Only "full" is full: anything else is drawn as the narrower access the gate gives it.
  const scope: PersonScope = p.scope === 'full' ? 'full' : 'samples';
  return { ...statusOf(p, now), scope, password: scope === 'samples' && p.password === true };
}

function statusOf(p: PersonView, now: number): Omit<PersonRow, 'scope'> {
  switch (p.status) {
    case 'active':
      return { email: p.email, last: `${p.last_device || 'A device'} · ${p.last_sign_in ? when(p.last_sign_in) : 'now'}`, tone: 'ok', status: 'Active' };
    case 'unused':
      return { email: p.email, last: 'never signed in', tone: 'mute', status: 'Code not used yet' };
    case 'locked': {
      const min = Math.max(1, Math.ceil(((p.locked_until ?? now) - now) / 60));
      return { email: p.email, last: `locked ${min} min · 5 wrong codes`, tone: 'warn', status: 'Locked' };
    }
    case 'paused':
      return { email: p.email, last: `paused by you${p.paused_at ? ', ' + day(p.paused_at) : ''}`, tone: 'mute', status: 'Paused', paused: true };
  }
}

export class OwnerOnlyError extends Error {
  constructor(message = 'People and access can only be managed on the computer running Spekin.') {
    super(message);
    this.name = 'OwnerOnlyError';
  }
}

async function call(path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: 'Spekin’s server is not answering. Try again in a moment.' } };
  }
}
const msg = (d: Record<string, unknown>) => {
  if (typeof d.message === 'string' && d.message.trim()) return d.message;
  if (typeof d.error === 'string' && d.error.trim()) return d.error;
  if (d.error && typeof d.error === 'object' && typeof (d.error as { message?: unknown }).message === 'string') {
    return (d.error as { message: string }).message;
  }
  return 'That did not work. Try again.';
};

/** The live list: the Rust server's /api/people. */
export const livePeople: PeopleSource = {
  list: async () => {
    const r = await call('/api/people');
    if (!r.ok) {
      if (r.status === 403 || r.data.error === 'owner_only') {
        throw new OwnerOnlyError(typeof r.data.message === 'string' ? r.data.message : undefined);
      }
      throw new Error(msg(r.data));
    }
    const now = Math.floor(Date.now() / 1000);
    return [OWNER, ...((r.data.people as PersonView[] | undefined) ?? []).map((p) => rowOf(p, now))];
  },
  add: async (email, scope) => {
    const r = await call('/api/people', { email, scope });
    return r.ok ? { ok: true, code: String(r.data.code), email: String(r.data.email), scope: r.data.scope === 'full' ? 'full' : 'samples' } : { ok: false, message: msg(r.data) };
  },
  renew: async (email) => {
    const r = await call('/api/people/code', { email });
    return r.ok ? { ok: true, code: String(r.data.code), email: String(r.data.email) } : { ok: false, message: msg(r.data) };
  },
  pause: async (email, paused) => {
    const r = await call('/api/people/pause', { email, paused });
    return r.ok ? { ok: true } : { ok: false, message: msg(r.data) };
  },
  remove: async (email) => {
    const r = await call('/api/people/remove', { email });
    return r.ok ? { ok: true } : { ok: false, message: msg(r.data) };
  },
  setup: async (email) => {
    const r = await call('/api/people/setup', { email });
    if (!r.ok) return { ok: false, message: msg(r.data) };
    const url = typeof r.data.url === 'string' ? r.data.url : null;
    return { ok: true, email: String(r.data.email), link: url ?? String(r.data.path), full: url !== null };
  },
  clearPassword: async (email) => {
    const r = await call('/api/people/password/clear', { email });
    return r.ok ? { ok: true } : { ok: false, message: msg(r.data) };
  },
};

/** The sample list (sample/parts/real.mjs REAL_PEOPLE); codes come from a fixed list so states repeat. */
export function samplePeople(): PeopleSource {
  let rows: PersonRow[] = sampleData.REAL_PEOPLE.map(([email, role, last, tone, status, scope]) => ({ email, last, tone, status, scope, owner: role === 'owner', paused: status === 'Paused' }));
  const codes = ['h4tmw-8qzpe-r2kcn-5xvda', 'p9dke-3wqab-t7hmc-x2nrf', 'm5gzr-k8vtn-c3pwe-q6yhb'];
  let next = 0;
  const code = () => codes[next++ % codes.length] ?? codes[0]!;
  return {
    list: async () => rows,
    add: async (raw, scope) => {
      const email = raw.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: 'That is not an e-mail address.' };
      if (rows.some((r) => r.email === email)) return { ok: false, message: `${email} is already on the list.` };
      rows = [...rows, { email, last: 'never signed in', tone: 'mute', status: 'Code not used yet', scope }];
      return { ok: true, code: code(), email, scope };
    },
    renew: async (email) => {
      rows = rows.map((r) => (r.email === email ? { ...r, last: 'never signed in', tone: 'mute', status: 'Code not used yet', paused: false } : r));
      return { ok: true, code: code(), email };
    },
    pause: async (email, paused) => {
      rows = rows.map((r) => (r.email === email ? (paused ? { ...r, last: 'paused by you, now', tone: 'mute', status: 'Paused', paused: true } : { ...r, last: 'never signed in', tone: 'mute', status: 'Code not used yet', paused: false }) : r));
      return { ok: true };
    },
    remove: async (email) => {
      rows = rows.filter((r) => r.email !== email);
      return { ok: true };
    },
    setup: async (email) => ({ ok: true, email, link: 'https://spekin.example/set-password#t=Qm9vdHN0cmFwLWxpbmstZm9yLXRoZS1zYW1wbGU', full: true }),
    clearPassword: async (email) => {
      rows = rows.map((r) => (r.email === email ? { ...r, password: false } : r));
      return { ok: true };
    },
  };
}

export function PeopleScreen({ source }: { source: PeopleSource }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<PersonRow[] | null>(null);
  const [error, setError] = useState('');
  const [ownerOnly, setOwnerOnly] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [scope, setScope] = useState<PersonScope>('full');
  const [shown, setShown] = useState<{ email: string; code: string; samples: boolean } | null>(null);
  const [link, setLink] = useState<{ email: string; link: string; full: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(() => {
    source.list().then(
      (r) => {
        setOwnerOnly(null);
        setError('');
        setRows(r);
      },
      (e: unknown) => {
        if (e instanceof OwnerOnlyError) {
          setOwnerOnly(e.message);
          setError('');
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      },
    );
  }, [source]);
  useEffect(load, [load]);

  const show = (a: { ok: true; code: string; email: string; scope?: PersonScope } | { ok: false; message: string }) => {
    if (a.ok) {
      const scopeNow = a.scope ?? (rows ?? []).find((r) => r.email === a.email)?.scope ?? 'full';
      setShown({ email: a.email, code: a.code, samples: scopeNow === 'samples' });
      setLink(null);
      setCopied(false);
      setError('');
    } else setError(a.message);
    load();
  };
  const done = (a: { ok: true } | { ok: false; message: string }) => {
    if (!a.ok) setError(a.message);
    else setError('');
    load();
  };
  const add = async () => {
    const a = await source.add(adding, scope);
    if (a.ok) setAdding('');
    show(a);
  };

  const list = rows ?? [];
  const count = list.length;
  return (
    <div className="sp-app rea-app1 ap-people" data-screen="S62">
      <header className="sp-top">
        <NavMark feature="F541" />
        <span className="rea-crumb">
          Settings<span>/</span>
          <b>People and access</b>
        </span>
        <span className="sp-fill" />
        <Pill tone="mute" label="owner only" />
        <ScreenChip n="S62" />
      </header>
      <div className="sp-body rea-solo">
        <section className="sp-main" aria-label="People and access">
          <div className="rea">
            <div className="rea-h" data-feature="F657">
              <div className="rea-ht">
                <h2>People and access</h2>
                {!ownerOnly ? <Pill tone="mute" label={`${count} ${count === 1 ? 'person' : 'people'}`} /> : null}
              </div>
              <p>Who may sign in to this Spekin from another device. Only you, the owner, see this page. Codes are stored as a hash; nobody can read them back.</p>
              {ownerOnly ? (
                <div className="sp-banner" role="status" data-owner-only="">
                  <p>
                    <b>Managed on the host computer.</b> {ownerOnly} Open Spekin directly on the Mac running it to add, pause, or remove people.
                  </p>
                  <Btn sm cls="ghost" label="Back to Settings" does="Returns to Workspace settings" feature="F743" onClick={() => navigate('/settings')} />
                </div>
              ) : (
                <form
                  className="rea-acts"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void add();
                  }}
                >
                  <label className="gpa-fl">
                    <span className="l">Add a person</span>
                    <span className="gpa-in ap-ta-wrap">
                      {adding ? <span>{adding}</span> : <span className="ph">name@company.com</span>}
                      <input className="ap-gpa-input" type="email" autoComplete="off" spellCheck={false} aria-label="Add a person" value={adding} onChange={(e) => setAdding(e.target.value)} />
                    </span>
                  </label>
                  <Btn sm cls="ink" icon="plus" label="Add and make a code" does="Adds the e-mail to the list with the access you chose and shows their code once" feature="F657" onClick={() => void add()} />
                </form>
              )}
            </div>
            {!ownerOnly ? (
              <>
                <div className="rea-addscope" data-feature="F680">
              <span className="rea-sk" id="rea-scope-l">
                Access
              </span>
              <div className="rea-seg" role="radiogroup" aria-labelledby="rea-scope-l">
                <button type="button" role="radio" aria-checked={scope === 'full'} data-does="The person sees everything you see, except People and access" data-feature="F680" onClick={() => setScope('full')}>
                  Full access
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === 'samples'}
                  data-does="The person opens the two sample projects only and can change nothing; your own and linked projects stay hidden"
                  data-feature="F680"
                  onClick={() => setScope('samples')}
                >
                  Samples only (read-only)
                </button>
              </div>
              <p className="rea-fine">
                {scope === 'samples'
                  ? 'Samples only: the sample projects Meranti Yard and Meranti Live, read-only. Your own and linked projects, lists and changes answer 403.'
                  : 'Full access: everything you see, except this page.'}
              </p>
            </div>
            {error ? (
              <p className="gpa-hint err" role="alert">
                {error}
              </p>
            ) : null}
            {shown ? (
              <div className="rea-newcode" data-feature="F659" role="status">
                <div className="rea-sumh">
                  <b>Code for {shown.email}</b>
                  <span>{copied ? 'copied · give it to them yourself' : 'shown once · copy it now'}</span>
                  {shown.samples ? (
                    <span className="rea-acc" data-feature="F680">
                      <Pill tone="acc" label="Samples only · read-only" />
                    </span>
                  ) : null}
                </div>
                <code className="rea-code">{shown.code}</code>
                <div className="rea-acts">
                  <Btn
                    sm
                    cls="ink"
                    icon="link"
                    label="Copy code"
                    does="Copies the code; give it to the person yourself (chat, in person). Spekin never e-mails it"
                    feature="F659"
                    onClick={() => {
                      copyText(shown.code);
                      setCopied(true);
                    }}
                  />
                  <Btn sm cls="plain" label="Done" does="Closes; the code cannot be shown again, only replaced" feature="F659" onClick={() => setShown(null)} />
                </div>
              </div>
            ) : null}
            {link ? (
              <div className="rea-newcode" data-feature="F683" role="status">
                <div className="rea-sumh">
                  <b>Set-password link for {link.email}</b>
                  <span>{copied ? 'copied · give it to the tester only' : 'works once · 30 minutes · copy it now'}</span>
                </div>
                <code className="rea-code">{link.link}</code>
                <div className="rea-acts">
                  <Btn
                    sm
                    cls="ink"
                    icon="link"
                    label="Copy link"
                    does="Copies the link; give it to the tester only. It sets a password once, then stops working"
                    feature="F683"
                    onClick={() => {
                      copyText(link.link);
                      setCopied(true);
                    }}
                  />
                  <Btn sm cls="plain" label="Done" does="Closes; the link cannot be shown again, only replaced" feature="F683" onClick={() => setLink(null)} />
                </div>
                <p className="rea-fine">
                  {link.full ? '' : 'Put this Spekin’s tailnet address in front of it (set SPEKIN_PUBLIC_URL to show it here). '}The password it sets opens the sample projects only, from any browser, with the same lockout as a code. Remove it here any time.
                </p>
              </div>
            ) : null}
            <div className="rea-ppl" role="table" aria-label="People" data-feature="F658">
              <div className="rea-thd2" role="row">
                <span>Person</span>
                <span>Access</span>
                <span>Last sign-in</span>
                <span>Status</span>
                <span />
              </div>
              {list.map((p) => (
                <div className="rea-prow2" role="row" key={p.email}>
                  <b>{p.email}</b>
                  {p.owner ? (
                    <span className="rea-acc">Everything</span>
                  ) : p.scope === 'samples' ? (
                    <span className="rea-acc" data-feature="F680">
                      <Pill tone="acc" label="Samples only" />
                    </span>
                  ) : (
                    <span className="rea-acc">Full</span>
                  )}
                  <span>{p.last}</span>
                  <Pill tone={p.tone} label={p.status} />
                  <span className="rea-acts">
                    {p.owner ? (
                      <span className="rea-fine">you</span>
                    ) : (
                      <>
                        <Btn sm label="New code" does={`Makes a new code for ${p.email}, shown to you once to copy; the old code and every session of ${p.email} stop at once`} feature="F658" onClick={() => void source.renew(p.email).then(show)} />
                        {p.scope === 'samples' ? (
                          <>
                            <Btn
                              sm
                              label="Password link"
                              does={`Makes a one-time link, for 30 minutes, that lets ${p.email} set a password; shown to you once to copy`}
                              feature="F683"
                              onClick={() =>
                                void source.setup(p.email).then((a) => {
                                  if (a.ok) {
                                    setShown(null);
                                    setCopied(false);
                                    setLink({ email: a.email, link: a.link, full: a.full });
                                    setError('');
                                  } else setError(a.message);
                                  load();
                                })
                              }
                            />
                            {p.password ? (
                              <Btn
                                sm
                                cls="plain"
                                label="Remove password"
                                does={`Removes the password of ${p.email} and signs them out now`}
                                feature="F683"
                                onClick={() => {
                                  if (window.confirm(`Remove the password of ${p.email}? Their sessions stop at once.`)) void source.clearPassword(p.email).then(done);
                                }}
                              />
                            ) : null}
                          </>
                        ) : null}
                        <Btn
                          sm
                          cls="plain"
                          label={p.paused ? 'Resume' : 'Pause'}
                          does={p.paused ? `Lets ${p.email} sign in again` : `Stops ${p.email} from signing in and signs them out now`}
                          feature="F658"
                          onClick={() => void source.pause(p.email, !p.paused).then(done)}
                        />
                        <IconBtn
                          sm
                          icon="x"
                          label={`Remove ${p.email}`}
                          does={`Removes ${p.email} from the list after you confirm`}
                          feature="F658"
                          onClick={() => {
                            if (window.confirm(`Remove ${p.email}? Their code and every session stop at once.`)) void source.remove(p.email).then(done);
                          }}
                        />
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <p className="rea-fine">
              {rows && count <= 1 ? 'Only you so far. Add a person to let them sign in from another device. ' : ''}This computer itself never needs a code.
            </p>
              </>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
