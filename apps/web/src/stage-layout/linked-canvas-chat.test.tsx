// S67 linked/native board chat: file edits require an explicit one-message approval; samples-only stays blocked.
// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScopeContext } from '../auth/scope';
import { LinkedCanvasBoard } from './LinkedCanvasBoard';
import type { StageReader } from './stage-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const reader: StageReader = {
  async content(_id, path) {
    return { path, content: '<!doctype html><title>Fixture board</title><h1>Design</h1>', truncated: false, binary: false };
  },
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

async function draw(scope: 'full' | 'samples') {
  await act(async () => {
    root.render(
      <ScopeContext.Provider value={scope}>
        <LinkedCanvasBoard
          projectId="link-fixture"
          projectName="Fixture app"
          initialBoard="docs/design/board.html"
          allBoards={['docs/design/board.html']}
          reader={reader}
          onCloseAll={() => undefined}
          onOpenFiles={() => undefined}
          onOpenRawFile={() => undefined}
        />
      </ScopeContext.Provider>,
    );
  });
  await settle();
}

async function typeMessage(text: string) {
  const box = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message composer"]');
  expect(box).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
    box!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const sendButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Send"]');

describe('S67 linked Design chat write access', () => {
  it('requires explicit per-message edit approval and sends it to stage chat', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ reply: 'Updated the board.', model: 'Claude', elapsed_ms: 50 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await draw('full');
    expect(container.querySelector('.sp-est')?.textContent).toBe('ask only');
    expect(container.textContent).toContain('choose Allow edits before sending');

    const allowEdits = container.querySelector<HTMLButtonElement>('button[aria-label="Allow file edits for next message"]');
    expect(allowEdits).not.toBeNull();
    await act(async () => allowEdits?.click());
    expect(container.querySelector('.sp-est')?.textContent).toBe('can edit');
    await typeMessage('Please change the board heading');
    await act(async () => sendButton()?.click());
    await settle();
    expect(fetchMock).toHaveBeenCalledWith('/api/chat/stage', expect.objectContaining({ method: 'POST' }));
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ project_id: 'link-fixture', message: 'Please change the board heading', allow_edits: true });
    expect(container.querySelector('.sp-est')?.textContent).toBe('ask only');
    expect(container.textContent).toContain('Updated the board.');
  });

  it('keeps sample scope read-only and does not call the server', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await draw('samples');
    expect(container.querySelector('.sp-est')?.textContent).toBe('read-only');
    await typeMessage('Please change the board heading');
    await act(async () => sendButton()?.click());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Sample projects are read-only');
  });
});
