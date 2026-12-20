import { describe, expect, it } from 'vitest';
import type { LiveProjectView, ProjectDomain, Stage, UsageSnapshot } from '@spekin/contracts';
import { createLiveProjects, type LiveBackends } from './live';
import type { OdProject } from './od-types';

const STAGES: Stage[] = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'].map((id, i) => ({
  id: id as Stage['id'],
  n: '0' + (i + 1),
  name: id,
  st: 'ring',
  text: 'Not started',
}));
const IDEA = 'Track steel tonnage against budget for every package.';
const usage: UsageSnapshot = { used: 0, reserved: 0, pending: 0, committed: 0, cap: 5000, left: 5000, severity: 'calm' };

/** An engine and a server kept in memory, recording what they were asked. */
function fakes() {
  const engine = new Map<string, OdProject>();
  const server = new Map<string, LiveProjectView>();
  const asked: string[] = [];
  let clock = 1000;
  const backends: LiveBackends = {
    newId: () => 'new-' + (engine.size + 1),
    engine: {
      projects: async () => (asked.push('engine list'), [...engine.values()]),
      project: async (id) => (asked.push('engine read ' + id), engine.get(id) ?? null),
      renameProject: async (id, name) => {
        asked.push('engine rename ' + id);
        const p: OdProject = { ...engine.get(id)!, name };
        engine.set(id, p);
        return p;
      },
      createProject: async ({ id, name, pendingPrompt }) => {
        asked.push('engine create ' + id);
        const p: OdProject = { id, name, pendingPrompt, createdAt: (clock += 1), updatedAt: clock };
        engine.set(id, p);
        return p;
      },
    },
    server: {
      list: async () => (asked.push('server list'), [...server.values()]),
      check: async ({ idea }) => (asked.push('check'), { name: 'Named from idea', idea: idea.trim() }),
      init: async (id, req) => {
        asked.push('init ' + id);
        const row = server.get(id) ?? {
          record: { id, project: { name: req.name, product: '', increment: '', spec: '', user: '', initials: '' }, stages: STAGES, domain: req.domain ?? null, idea: req.idea ?? '', created_at: 1 },
          deleted: false,
          days_left: 0,
        };
        server.set(id, row);
        return row;
      },
      delete: async (id) => {
        asked.push('delete ' + id);
        server.set(id, { ...server.get(id)!, deleted: true, days_left: 30 });
      },
      restore: async (id) => {
        asked.push('restore ' + id);
        server.set(id, { ...server.get(id)!, deleted: false, days_left: 0 });
      },
      usage: async () => usage,
    },
  };
  return { backends, engine, server, asked };
}

const put = (m: Map<string, OdProject>, id: string, createdAt: number, name = id) => m.set(id, { id, name, createdAt, updatedAt: createdAt });

describe('live projects (OD-A2)', () => {
  it('creates through the server check, then the engine, then the server stages', async () => {
    const f = fakes();
    const id = await createLiveProjects(f.backends).create('control' as ProjectDomain, '  ' + IDEA + '  ');
    expect(id).toBe('new-1');
    expect(f.asked).toEqual(['check', 'engine create new-1', 'init new-1']);
    expect(f.engine.get(id)).toMatchObject({ name: 'Named from idea', pendingPrompt: IDEA });
    expect(f.server.get(id)?.record).toMatchObject({ domain: 'control', idea: IDEA });
  });

  it('asks the engine for nothing when the server refuses the input', async () => {
    const f = fakes();
    f.backends.server.check = async () => Promise.reject(new Error('the idea needs at least 20 characters'));
    await expect(createLiveProjects(f.backends).create('control', 'short')).rejects.toThrow('at least 20');
    expect(f.asked).toEqual([]);
  });

  it('says the project exists in the engine when only saving its stages failed', async () => {
    const f = fakes();
    f.backends.server.init = async () => Promise.reject(new Error('disk full'));
    await expect(createLiveProjects(f.backends).create('control', IDEA)).rejects.toThrow(/created.*stages were not saved.*disk full/);
  });

  it("lists the engine's projects newest first, with Spekin's stages and deletion marks", async () => {
    const f = fakes();
    put(f.engine, 'old', 10);
    put(f.engine, 'new', 30, 'Newest');
    put(f.engine, 'gone', 20);
    await f.backends.server.init('old', { name: 'old', domain: 'finance', idea: IDEA });
    await f.backends.server.init('gone', { name: 'gone' });
    await f.backends.server.delete('gone');
    // A record whose project the engine no longer has is not listed.
    await f.backends.server.init('orphan', { name: 'orphan' });

    const list = await createLiveProjects(f.backends).list();

    expect(list.live.map((p) => [p.id, p.name, p.domain, p.stages.length, p.tracked])).toEqual([
      ['new', 'Newest', null, 0, false],
      ['old', 'old', 'finance', 8, true],
    ]);
    expect(list.deleted).toMatchObject([{ id: 'gone', daysLeft: 30 }]);
  });

  it('opens a project the engine has, adopting one Spekin has not seen', async () => {
    const f = fakes();
    put(f.engine, 'cli', 10, 'Made by od');
    const opened = await createLiveProjects(f.backends).open('cli');
    expect(opened).toMatchObject({ state: 'ready', project: { id: 'cli', name: 'Made by od', domain: null }, usage });
    expect(f.asked).toEqual(['engine read cli', 'init cli']);
  });

  it('answers missing for an unknown id and writes nothing', async () => {
    const f = fakes();
    expect(await createLiveProjects(f.backends).open('nope')).toEqual({ state: 'missing' });
    expect(f.server.size).toBe(0);
  });

  it('answers deleted for a project in Recently deleted', async () => {
    const f = fakes();
    put(f.engine, 'a', 10);
    const projects = createLiveProjects(f.backends);
    await projects.remove({ id: 'a', name: 'a' });
    expect(f.asked).toEqual(['init a', 'delete a']);
    expect(await projects.open('a')).toMatchObject({ state: 'deleted', project: { id: 'a', daysLeft: 30 } });
    await projects.restore('a');
    expect(await projects.open('a')).toMatchObject({ state: 'ready' });
  });
});
