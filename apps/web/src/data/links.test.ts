import type { GitStatus, LinkDetail, LinkedEntry } from '@spekin/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { folderName, gitLine, linkedFolders } from './links';

const entry = (id: string, path: string, present = true): LinkedEntry => ({
  present,
  link: {
    id,
    name: id === 'milestonium' ? 'Milestonium' : id,
    description: '',
    path,
    stages: [
      { stage: 'planning', summary: '', files: ['README.md', 'docs/plan.md'] },
      { stage: 'frontend', summary: '', files: ['src/app.ts'] },
    ],
    hosting: { provider: '', url: '', status: '', last_checked: '' },
    tasks: [{ path: 'TODO.md', items: [] }],
    created_at: 1n,
    updated_at: 1n,
  },
});
const git = (over: Partial<GitStatus> = {}): GitStatus => ({
  is_repo: true,
  branch: 'main',
  upstream: '',
  ahead: 0n,
  behind: 0n,
  files: [],
  remote: '',
  head: '',
  last_commit: '',
  ...over,
});
const http = (status: number, code: string, message: string) => new ApiError('http', message, { url: '/api/links', status, code });

function backends(over: Partial<Parameters<typeof linkedFolders>[0]> = {}) {
  return {
    list: vi.fn(async () => [entry('milestonium', '/x/Milestonium'), entry('gone', '/x/Gone', false)]),
    create: vi.fn(async (): Promise<LinkDetail> => ({ entry: entry('milestonium', '/x/Milestonium'), git: git() })),
    git: vi.fn(async () => git({ files: [{ path: 'a', status: ' M' }] as GitStatus['files'] })),
    ...over,
  };
}

describe('linked folders (link-in-place panel)', () => {
  it('names a folder from its path and writes the git line', () => {
    expect(folderName('/Users/you/Developer/Milestonium/')).toBe('Milestonium');
    expect(gitLine(git())).toBe('main · 0 uncommitted');
    expect(gitLine(git({ is_repo: false }))).toBe('No git');
    expect(gitLine(null)).toBe('No git');
  });

  it('lists each folder with its git line, and none for a folder that is gone', async () => {
    const api = backends();
    expect(await linkedFolders(api).list()).toEqual([
      { id: 'milestonium', name: 'Milestonium', path: '/x/Milestonium', present: true, git: 'main · 1 uncommitted' },
      { id: 'gone', name: 'gone', path: '/x/Gone', present: false, git: '' },
    ]);
    expect(api.git).toHaveBeenCalledTimes(1);
  });

  it('links a folder: files across the stages, task lists, hosting, and sends the name only when typed', async () => {
    const api = backends();
    const done = await linkedFolders(api).link('  /x/Milestonium ', ' ');
    expect(api.create).toHaveBeenCalledWith({ path: '/x/Milestonium' });
    expect(done).toMatchObject({ at: 'linked', files: 3, taskLists: 1, hosting: 'not set', isRepo: true });
    await linkedFolders(api).link('/x/Milestonium', 'Milestones');
    expect(api.create).toHaveBeenLastCalledWith({ path: '/x/Milestonium', name: 'Milestones' });
  });

  it('links a plain folder without git (owner, 12 Dec)', async () => {
    const api = backends({ create: vi.fn(async () => ({ entry: entry('notes', '/x/notes'), git: git({ is_repo: false }) })) });
    expect(await linkedFolders(api).link('/x/notes', '')).toMatchObject({ at: 'linked', isRepo: false });
  });

  it.each([
    [http(422, 'folder_not_found', '`/x/Nope` is not a folder on this computer'), { at: 'notfound', path: '/x/Nope' }],
    [http(409, 'link_id_taken', 'the id `milestonium` already links to `/old/Milestonium`'), { at: 'taken', id: 'milestonium', existing: '/old/Milestonium' }],
    [http(503, 'links_unavailable', 'this server keeps no link records'), { at: 'nodata' }],
    [new TypeError('Failed to fetch'), { at: 'failed', detail: 'Failed to fetch' }],
  ])('names the refusal %#', async (error, expected) => {
    const api = backends({ create: vi.fn(async () => Promise.reject(error)) });
    expect(await linkedFolders(api).link('/x/Nope', '')).toEqual(expected);
  });
});
