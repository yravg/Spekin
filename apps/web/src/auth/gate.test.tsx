// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { GATE_SAMPLE, GateScreen, liveSignIn, sampleSignIn } from './GateScreen';
import { OwnerOnlyError, PeopleScreen, rowOf, samplePeople } from './PeopleScreen';
import { liveSignOut, readMe, SessionGate } from './SessionGate';
import { SetPasswordScreen } from './SetPasswordScreen';
import { SignOutButton } from './SignOutButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<MemoryRouter>{node}</MemoryRouter>));
  return { host, done: () => act(() => root.unmount()) };
}
const fill = (el: HTMLInputElement, v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

afterEach(() => vi.unstubAllGlobals());

describe('S62 sign-in gate', () => {
  it('the sample: only the right code gets in; 5 wrong tries lock the e-mail', async () => {
    const s = sampleSignIn(0);
    expect(await s({ email: GATE_SAMPLE.email, code: 'wrong-code', stay: true })).toEqual({ ok: false, message: 'That e-mail and code do not match. 4 tries left, then wait 15 minutes.' });
    for (let i = 0; i < 3; i++) await s({ email: GATE_SAMPLE.email, code: 'x', stay: true });
    const locked = await s({ email: GATE_SAMPLE.email, code: 'x', stay: true });
    expect(locked.ok).toBe(false);
    expect(!locked.ok && locked.message).toMatch(/^Too many wrong tries/);
    expect(await sampleSignIn(0)({ email: 'RINA@meranti.example ', code: GATE_SAMPLE.code, stay: true })).toEqual({ ok: true });
  });

  it('live: the server’s tries left reach the message; no answer says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'mismatch', tries_left: 1 }), { status: 401 })));
    expect(await liveSignIn({ email: 'a@b.co', code: 'c', stay: true })).toEqual({ ok: false, message: 'That e-mail and code do not match. 1 try left, then wait 15 minutes.' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('down'))));
    expect(await liveSignIn({ email: 'a@b.co', code: 'c', stay: true })).toEqual({ ok: false, message: 'Spekin’s server is not answering. Try again in a moment.' });
  });

  it('real labels; a wrong code shows the message under Code and half the code; the signed-out banner', async () => {
    const onIn = vi.fn();
    const m = mount(<GateScreen submit={sampleSignIn(0)} host="spekin.example" reason="paused" onIn={onIn} />);
    expect(m.host.querySelector('[data-feature="F656"]')?.textContent).toContain('You were signed out.');
    const email = m.host.querySelector<HTMLInputElement>('input[aria-label="E-mail"]')!;
    const code = m.host.querySelector<HTMLInputElement>('input[aria-label="Code"]')!;
    expect(code.type).toBe('password');
    fill(email, GATE_SAMPLE.email);
    fill(code, 'kq7pm-x2rtn-aaaaa-bbbbb');
    expect(m.host.textContent).toContain('•••••-•••••-•••••-•••••');
    act(() => m.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    await flush();
    expect(m.host.querySelector('[role="alert"]')?.textContent).toBe('That e-mail and code do not match. 4 tries left, then wait 15 minutes.');
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(m.host.textContent).toContain('kq7pm-x2rtn-…');
    expect(onIn).not.toHaveBeenCalled();
    fill(code, GATE_SAMPLE.code);
    act(() => m.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    await flush();
    expect(onIn).toHaveBeenCalledOnce();
    m.done();
  });

  it('readMe: no gate in front means signed in locally; the gate’s answer is read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    expect(await readMe()).toEqual({ local: true, signedIn: true, email: null, reason: null, scope: 'full' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ local: false, signedIn: false, reason: 'code' }), { status: 200 })));
    expect(await readMe()).toEqual({ local: false, signedIn: false, email: null, reason: 'code', scope: 'full' });
    // Item 92 / S73: the gate's scope reaches the app; only samples narrows, anything else reads as full.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ local: false, signedIn: true, email: 'bot@x.io', scope: 'samples' }), { status: 200 })));
    expect(await readMe()).toEqual({ local: false, signedIn: true, email: 'bot@x.io', reason: null, scope: 'samples' });
  });

  it('sign-out: hidden locally, visible remotely, posts to /__spekin/sign-out and shows You signed out on GateScreen', async () => {
    const calls: { url: string; method?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method });
        if (url === '/__spekin/me') {
          return new Response(JSON.stringify({ local: false, signedIn: true, email: 'rina@meranti.example', scope: 'full' }), { status: 200 });
        }
        if (url === '/__spekin/sign-out') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const m = mount(
      <Routes>
        <Route element={<SessionGate />}>
          <Route path="*" element={<SignOutButton showEmail />} />
        </Route>
      </Routes>,
    );
    await flush();
    await flush();
    expect(m.host.querySelector('[data-session-email]')?.textContent).toBe('rina@meranti.example');
    const btn = m.host.querySelector<HTMLButtonElement>('[data-sign-out]')!;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain('Sign out');

    act(() => btn.click());
    await flush();
    await flush();
    expect(calls.some((c) => c.url === '/__spekin/sign-out' && c.method === 'POST')).toBe(true);
    expect(m.host.querySelector('[data-screen="S62"]')).not.toBeNull();
    expect(m.host.querySelector('[data-feature="F656"]')?.textContent).toContain('You signed out.');
    m.done();

    // Local sessions render nothing for SignOutButton
    const localHost = mount(<SignOutButton showEmail />);
    expect(localHost.host.querySelector('[data-sign-out]')).toBeNull();
    localHost.done();

    // liveSignOut swallows network errors cleanly
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    await expect(liveSignOut()).resolves.toBeUndefined();
  });
});

describe('S62 People and access', () => {
  it('server rows read as drawn', () => {
    const base = { last_device: null, last_sign_in: null, locked_until: null, paused_at: null, scope: 'full' as const, password: false, setup_until: null };
    expect(rowOf({ ...base, email: 'b@x.co', status: 'unused' }, 0)).toMatchObject({ last: 'never signed in', tone: 'mute', status: 'Code not used yet' });
    expect(rowOf({ ...base, email: 't@x.co', status: 'locked', locked_until: 900 }, 0)).toMatchObject({ last: 'locked 15 min · 5 wrong codes', tone: 'warn', status: 'Locked' });
    expect(rowOf({ ...base, email: 's@x.co', status: 'paused', paused_at: 0 }, 0)).toMatchObject({ status: 'Paused', paused: true });
    expect(rowOf({ ...base, email: 'r@x.co', status: 'active', last_device: 'iPhone', last_sign_in: 0 }, 0).last).toMatch(/^iPhone · /);
    // Item 92: the access reads through; anything but "full" is drawn as the narrower one.
    expect(rowOf({ ...base, email: 'r@x.co', status: 'unused' }, 0).scope).toBe('full');
    expect(rowOf({ ...base, email: 'v@x.co', status: 'unused', scope: 'samples' }, 0).scope).toBe('samples');
    expect(rowOf({ ...base, email: 'w@x.co', status: 'unused', scope: 'admin' as never }, 0).scope).toBe('samples');
  });

  it('adds a person as Samples only (read-only) and shows that access in the list and on the code', async () => {
    const m = mount(<PeopleScreen source={samplePeople()} />);
    await flush();
    const radios = () => [...m.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios().map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['Full access', 'true'], ['Samples only (read-only)', 'false']]);
    expect([...m.host.querySelectorAll('.rea-prow2')].map((r) => r.children[1]!.textContent)).toEqual(['Everything', 'Full', 'Full', 'Full', 'Full']);
    act(() => radios()[1]!.click());
    expect(radios()[1]!.getAttribute('aria-checked')).toBe('true');
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="Add a person"]')!, 'review@meranti.example');
    act(() => m.host.querySelector<HTMLButtonElement>('button[data-feature="F657"]')!.click());
    await flush();
    expect(m.host.querySelector('.rea-newcode')?.textContent).toContain('Samples only · read-only');
    const row = [...m.host.querySelectorAll('.rea-prow2')].find((r) => r.textContent?.includes('review@meranti.example'))!;
    expect(row.children[1]!.textContent).toBe('Samples only');
    m.done();
  });

  it('add shows the code once; New code, Pause and Remove change the list', async () => {
    const m = mount(<PeopleScreen source={samplePeople()} />);
    await flush();
    expect(m.host.querySelectorAll('.rea-prow2')).toHaveLength(5);
    expect(m.host.textContent).toContain('5 people');
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="Add a person"]')!, 'dewi@meranti.example');
    act(() => m.host.querySelector<HTMLButtonElement>('button[data-feature="F657"]')!.click());
    await flush();
    expect(m.host.querySelector('.rea-newcode')?.textContent).toContain('Code for dewi@meranti.example');
    expect(m.host.textContent).toContain('6 people');
    act(() => m.host.querySelector<HTMLButtonElement>('.rea-newcode button:last-child')!.click());
    expect(m.host.querySelector('.rea-newcode')).toBeNull();
    const row = () => [...m.host.querySelectorAll('.rea-prow2')].find((r) => r.textContent?.includes('rina@meranti.example'))!;
    act(() => [...row().querySelectorAll('button')].find((b) => b.textContent === 'Pause')!.click());
    await flush();
    expect(row().textContent).toContain('Paused');
    vi.stubGlobal('confirm', () => true);
    act(() => row().querySelector<HTMLButtonElement>('button[aria-label="Remove rina@meranti.example"]')!.click());
    await flush();
    expect(m.host.textContent).not.toContain('rina@meranti.example');
    m.done();
  });
});

describe('S76 password link and set-password page (item 92 follow-up)', () => {
  it('only a Samples only row has Password link; the link card shows once and the server row reads password', async () => {
    const m = mount(<PeopleScreen source={samplePeople()} />);
    await flush();
    expect(m.host.textContent).not.toContain('Password link');
    act(() => [...m.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')][1]!.click());
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="Add a person"]')!, 'review@meranti.example');
    act(() => m.host.querySelector<HTMLButtonElement>('button[data-feature="F657"]')!.click());
    await flush();
    const rowOfReview = () => [...m.host.querySelectorAll('.rea-prow2')].find((r) => r.textContent?.includes('review@meranti.example'))!;
    expect([...rowOfReview().querySelectorAll('button')].map((b) => b.textContent)).toContain('Password link');
    act(() => [...rowOfReview().querySelectorAll('button')].find((b) => b.textContent === 'Password link')!.click());
    await flush();
    const card = m.host.querySelector('[data-feature="F683"].rea-newcode');
    expect(card?.textContent).toContain('Set-password link for review@meranti.example');
    expect(card?.querySelector('code')?.textContent).toMatch(/\/set-password#t=/);
    expect(m.host.querySelector('[data-feature="F659"].rea-newcode')).toBeNull();
    m.done();
    const base = { last_device: null, last_sign_in: null, locked_until: null, paused_at: null, setup_until: null };
    expect(rowOf({ ...base, email: 'a@x.co', status: 'unused', scope: 'samples', password: true }, 0).password).toBe(true);
    expect(rowOf({ ...base, email: 'b@x.co', status: 'unused', scope: 'full', password: true }, 0).password).toBe(false);
  });

  it('reads the token from #t= once, drops it from the address, and spends the link once', async () => {
    window.history.replaceState(null, '', '/set-password#t=' + 'T'.repeat(43));
    const sent: { token: string; password: string }[] = [];
    let used = false;
    const submit = async (b: { token: string; password: string }) => {
      sent.push(b);
      if (used) return { ok: false as const, message: 'This link was used already or has expired. Ask the owner for a new one.' };
      used = true;
      return { ok: true as const, email: 'review@meranti.example' };
    };
    const m = mount(<SetPasswordScreen submit={submit} host="spekin.example" />);
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/set-password');
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="New password"]')!, 'a-long-test-passphrase-42');
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="Again"]')!, 'a-long-test-passphrase-4');
    act(() => m.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(m.host.textContent).toContain('The two passwords are not the same.');
    expect(sent).toEqual([]);
    fill(m.host.querySelector<HTMLInputElement>('input[aria-label="Again"]')!, 'a-long-test-passphrase-42');
    act(() => m.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(sent).toEqual([{ token: 'T'.repeat(43), password: 'a-long-test-passphrase-42' }]);
    expect(m.host.textContent).toContain('Password set');
    expect(m.host.textContent).toContain('review@meranti.example');
    expect(m.host.textContent).not.toContain('a-long-test-passphrase-42');
    m.done();
  });

  it('a page opened without a token says the link is not valid and sends nothing', async () => {
    window.history.replaceState(null, '', '/set-password');
    const submit = vi.fn();
    const m = mount(<SetPasswordScreen submit={submit} host="spekin.example" />);
    await flush();
    expect(m.host.textContent).toContain('This link is not valid.');
    act(() => m.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(submit).not.toHaveBeenCalled();
    m.done();
  });

  it('PeopleScreen shows a calm owner-only notice instead of a red alert when /api/people returns 403', async () => {
    const src = samplePeople();
    src.list = async () => {
      throw new OwnerOnlyError('People and access can only be managed on the computer running Spekin.');
    };
    const m = mount(<PeopleScreen source={src} />);
    await flush();
    expect(m.host.querySelector('[role="alert"]')).toBeNull();
    expect(m.host.querySelector('[data-owner-only]')?.textContent).toContain('Managed on the host computer.');
    expect(m.host.querySelector('[role="table"]')).toBeNull();
    m.done();
  });
});

