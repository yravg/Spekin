// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkFolderDialog } from './LinkFolder';
import { LiveProjectsHome } from './LiveProjectsHome';
import { combineIdeaWithAttachments } from './home-helpers';
import type { LinkedFolders } from '../data/links';
import type { LiveProjects } from '../data/live';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('ENT-01 frontend fixes (F753, F756)', () => {
  it('F753 does not inject raw %PDF binary garbage into idea and uploads attached image/text files on create', async () => {
    const uploadedAttachments: { projectId: string; count: number; names: string[] }[] = [];
    const mockProjects: LiveProjects = {
      list: async () => ({
        live: [
          {
            id: 'existing-1',
            name: 'Existing',
            idea: 'Existing live project so composer renders on Home',
            domain: 'control',
            createdAt: 1_760_000_000_000,
            stages: [],
            daysLeft: 0,
            tracked: true,
          },
        ],
        deleted: [],
      }),
      create: vi.fn(async (_domain, idea) => {
        expect(idea).not.toContain('%PDF-1.7');
        return 'proj-new';
      }),
      uploadAttachments: vi.fn(async (projectId: string, files: { name: string; kind: string; base64?: string; text?: string }[]) => {
        uploadedAttachments.push({ projectId, count: files.length, names: files.map((f) => f.name) });
      }),
      open: async () => ({ state: 'missing' }),
      remove: async () => undefined,
      restore: async () => undefined,
      rename: async () => undefined,
    };

    const mockLinks: LinkedFolders = {
      list: async () => [],
      picker: async () => ({ available: false, reason: 'test' }),
      pick: async () => null,
      suggest: async () => [],
      link: async () => ({ at: 'nodata' }),
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/']}>
          <LiveProjectsHome projects={mockProjects} links={mockLinks} />
        </MemoryRouter>,
      );
    });

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const pngFile = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'wireframe.png', { type: 'image/png' });
    const mdFile = new File(['# Full Architecture Spec\n'.repeat(30)], 'spec.md', { type: 'text/markdown' });
    const pdfFile = new File(['%PDF-1.7\n%\xE2\xE3\xCF\xD3 binary stream'], 'brief.pdf', { type: 'application/pdf' });

    await act(async () => {
      Object.defineProperty(fileInput, 'files', { value: [pngFile, mdFile, pdfFile], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const chipBtn = [...container.querySelectorAll<HTMLButtonElement>('button.int-chip')].find((b) =>
      b.textContent?.includes('Project control'),
    )!;
    await act(async () => chipBtn.click());

    const sendBtn = container.querySelector<HTMLButtonElement>('button.sp-send[aria-label="Start"]')!;
    await act(async () => sendBtn.click());

    const createBtn = [...container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('Create project'),
    )!;
    await act(async () => createBtn.click());

    expect(mockProjects.create).toHaveBeenCalledTimes(1);
    expect(mockProjects.uploadAttachments).toHaveBeenCalledTimes(1);
    expect(uploadedAttachments[0]).toEqual({
      projectId: 'proj-new',
      count: 3,
      names: ['wireframe.png', 'spec.md', 'brief.pdf'],
    });
    expect(
      combineIdeaWithAttachments('Build a variance dashboard for Meranti', [
        { id: '1', name: 'brief.pdf', size: 2048, kind: 'doc', excerpt: '%PDF-1.7 binary' },
      ]),
    ).not.toContain('%PDF');
  });

  it('F756 pre-populates LinkFolderDialog default storage path from Workspace Settings', async () => {
    const mockLinks: LinkedFolders = {
      list: async () => [],
      picker: async () => ({ available: false, reason: 'test' }),
      pick: async () => null,
      suggest: async () => [],
      link: async () => ({ at: 'nodata' }),
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <LinkFolderDialog
          links={mockLinks}
          defaultStoragePath="/Users/sample/SpekinProjects"
          onClose={() => undefined}
          onLinked={() => undefined}
          onOpen={() => undefined}
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Folder on this computer"]')!;
    expect(input.value).toBe('/Users/sample/SpekinProjects');
  });
});
