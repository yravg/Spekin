import type { GitStatus, LinkDetail, LinkedEntry, LinkSummary } from '@spekin/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { folderName, gitLine, linkedFolders, stageTones } from './links';

const entry = (id: string, path: string, present = true): LinkedEntry => ({
  present,
  link: {
    id,
    name: id === 'milestonium' ? 'Milestonium' : id,
    description: '',
    path,
    current_stage: 'planning',
    repo_roots: [],
    audit: { entries: [], head_hash: '' },
    stages: [
      { stage: 'planning', summary: '', files: ['README.md', 'docs/plan.md'] },
      { stage: 'frontend', summary: '', files: ['src/app.ts'] },
    ],
    hosting: { provider: '', url: '', url_by_owner: false, status: '', last_checked: '', response_ms: 0n, override_status: '' },
    tasks: [{ path: 'TODO.md', items: [] }],
    created_at: 1n,
    updated_at: id === 'milestonium' ? 200n : 100n,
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
const summary = (current_stage: string, site = 'not_set'): LinkSummary => ({
  present: true,
  current_stage,
  site: { status: site, overridden: false, measured: '' },
  site_url: '',
  latest_release: null,
  last_push: 1_765_000_000n,
  uncommitted: 1n,
});
const http = (status: number, code: string, message: string) => new ApiError('http', message, { url: '/api/links', status, code });

function backends(over: Partial<Parameters<typeof linkedFolders>[0]> = {}) {
  return {
    list: vi.fn(async () => [entry('milestonium', '/x/Milestonium'), entry('gone', '/x/Gone', false)]),
    create: vi.fn(async (): Promise<LinkDetail> => ({ entry: entry('milestonium', '/x/Milestonium'), git: git() })),
    git: vi.fn(async () => git({ files: [{ path: 'a', status: ' M' }] as GitStatus['files'] })),
    summary: vi.fn(async (id: string) => (id === 'milestonium' ? summary('frontend') : null)),
    suggest: vi.fn(async (path: string) => ({ path, candidates: [{ name: 'yravgMilestone', source: 'git remote' }, { name: 'Milestonium', source: 'folder' }] })),
    picker: vi.fn(async () => ({ available: true, reason: '' })),
    pick: vi.fn(async () => ({ path: '/x/Milestonium', cancelled: false })),
    ...over,
  };
}

describe('linked folders (link-in-place panel)', () => {
  it('draws the stage dots from the current stage: earlier ready, current in progress', () => {
    expect(stageTones('planning')).toEqual(['half', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring']);
    expect(stageTones('testing').filter((t) => t === 'ok')).toHaveLength(6);
    expect(stageTones('deploy')).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'half']);
    expect(stageTones('deploy', true)).toEqual(Array(8).fill('ok'));
    expect(stageTones('nonsense')[0]).toBe('half');
  });

  it('suggests names from the server, none for a blank path or a refusal, and opens the folder dialog', async () => {
    const api = backends();
    const links = linkedFolders(api);
    expect(await links.suggest('/x/Milestonium')).toEqual([
      { name: 'yravgMilestone', source: 'git remote' },
      { name: 'Milestonium', source: 'folder' },
    ]);
    expect(await links.suggest('  ')).toEqual([]);
    expect(api.suggest).toHaveBeenCalledTimes(1);
    const refused = linkedFolders(backends({ suggest: vi.fn(async () => Promise.reject(http(422, 'folder_not_found', 'no'))) }));
    expect(await refused.suggest('/nope')).toEqual([]);
    expect(await links.picker()).toEqual({ available: true });
    expect(await links.pick()).toBe('/x/Milestonium');
    const off = linkedFolders(
      backends({
        picker: vi.fn(async () => ({ available: false, reason: 'the folder dialog needs Spekin to run on a Mac' })),
        pick: vi.fn(async () => ({ path: '', cancelled: true })),
      }),
    );
    expect(await off.picker()).toEqual({ available: false, reason: 'the folder dialog needs Spekin to run on a Mac' });
    expect(await off.pick()).toBeNull();
  });

  it('names a folder from its path and writes the git line', () => {
    expect(folderName('/Users/you/Developer/Milestonium/')).toBe('Milestonium');
    expect(gitLine(git())).toBe('main · 0 uncommitted');
    expect(gitLine(git({ is_repo: false }))).toBe('No git');
    expect(gitLine(null)).toBe('No git');
  });

  it('lists each folder with its git line, and none for a folder that is gone', async () => {
    const api = backends();
    expect(await linkedFolders(api).list()).toEqual([
      {
        id: 'milestonium',
        name: 'Milestonium',
        path: '/x/Milestonium',
        present: true,
        git: 'main · 1 uncommitted',
        currentStage: 'frontend',
        stages: ['ok', 'ok', 'ok', 'half', 'ring', 'ring', 'ring', 'ring'],
        updatedAt: 200_000,
        lastPush: 1_765_000_000_000,
      },
      {
        id: 'gone',
        name: 'gone',
        path: '/x/Gone',
        present: false,
        git: '',
        currentStage: 'planning',
        stages: ['half', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring'],
        updatedAt: 100_000,
        lastPush: null,
      },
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
