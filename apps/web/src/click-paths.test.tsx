// @vitest-environment jsdom
// Controls that open another screen do what their board says (data-does), so every board state can be reached by
// clicks from a start page (yravg canvas board standard: a state needs at least one input). Sample mode.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { routes } from './routes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let at = '';

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function open(path: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  function App() {
    const l = useLocation();
    at = l.pathname + l.search;
    return useRoutes(routes);
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    ),
  );
}
const q = <T extends Element>(sel: string) => container.querySelector(sel) as T | null;
const byText = (sel: string, text: string) => [...container.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text)) ?? null;
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
};
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('click paths between screens (sample mode)', () => {
  it('F122 Start on Home asks the first interview question (S04)', async () => {
    await open('/');
    await click(q<HTMLButtonElement>('button.sp-send[aria-label="Start"]'));
    expect(at).toBe('/new/interview');
    expect(q('[data-screen="S04"] .gpa-q')).not.toBeNull();
  });

  it('F130 Create project asks the first interview question (S04)', async () => {
    await open('/projects');
    await click(byText('.int-ph button', 'New project'));
    await click(byText('[role="dialog"][aria-label="New project"] button', 'Create project'));
    expect(at).toBe('/new/interview');
  });

  it('a valid sign-in code lands on Home with an empty project list (S27 first)', async () => {
    await open('/masuk');
    await click(byText('button', 'Send me a code'));
    for (const [n, d] of [[4, '0'], [5, '0'], [6, '0']] as const) await type(q<HTMLInputElement>(`.gpa-otp input[aria-label="Digit ${n}"]`)!, d);
    await click(byText('button', 'Sign in'));
    expect(at).toBe('/welcome');
  });

  it('F471 a ticket on S15 opens it in S16', async () => {
    await open('/p/meranti-yard/planning?artifact=tickets');
    const row = [...container.querySelectorAll('.gpc-tr')].find((r) => r.querySelector('.id')?.textContent === 'T-05');
    await click(row?.querySelector<HTMLButtonElement>('.tt button') ?? null);
    expect(at).toBe('/p/meranti-yard/planning?artifact=ticket-T-05');
  });

  it('F477 Open S21 on the locked banner opens the canvas step (S21)', async () => {
    await open('/p/meranti-yard/planning?artifact=tickets');
    const row = [...container.querySelectorAll('.gpc-tr.locked')].find((r) => r.querySelector('.id')?.textContent === 'T-05') as HTMLElement;
    await act(async () => row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await click(byText('.sp-banner button', 'Open S21'));
    expect(at).toBe('/p/meranti-yard/design?artifact=canvas-step');
    expect(q('[data-screen="S21"]')).not.toBeNull();
  });
});
