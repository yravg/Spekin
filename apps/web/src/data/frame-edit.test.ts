// OD-A4 S32 and S31: change one element of a page, and ask for takes of it, in live mode.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { ChatState, SendOptions } from './chat';
import { createFrameWork, outerHtml, readTarget, type FrameWorkEngine, type PickedElement } from './frame-edit';
import type { OdFile, OdFileVersion } from './od-run';
import { takeName, takePath } from './takes';

/** The browser's storage, in memory. */
function memory(): Storage {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as Storage;
}

const PAGE = '<!doctype html><html><head><title>T</title></head><body><h1 id="title">Old</h1><p data-od-id="p">Spent</p></body></html>';
const target: PickedElement = { selector: 'body > h1:nth-of-type(1)', elementId: 'dom:body > h1:nth-of-type(1)', label: 'h1', text: 'Old', htmlHint: '<h1 id="title">', position: { x: 1, y: 2, width: 3, height: 4 } };

describe('what the preview says was clicked', () => {
  const message = { type: 'od:comment-target', elementId: 'dom:x', selector: 'x', domSelector: 'body > h1:nth-of-type(1)', label: 'h1', text: 'Old', htmlHint: '<h1>', position: { x: 1, y: 2, width: 3, height: 4 } };
  it('is read as an element with the CSS path of the document', () => {
    expect(readTarget(message)).toEqual({ ...target, elementId: 'dom:x', htmlHint: '<h1>' });
  });
  it('is ignored when it is not a whole element: another message, a free pin, wrong types', () => {
    expect(readTarget(null)).toBeNull();
    expect(readTarget({ ...message, type: 'od:comment-hover-x' })).toBeNull();
    expect(readTarget({ ...message, freePin: true })).toBeNull();
    expect(readTarget({ ...message, domSelector: 5, selector: undefined })).toBeNull();
    expect(readTarget({ ...message, position: 'no' })).toBeNull();
  });
  it('keeps only bounded text: the page writes this message', () => {
    const long = readTarget({ ...message, text: 'x'.repeat(5000), label: 'y\nz'.repeat(500), htmlHint: 'h'.repeat(5000) })!;
    expect(long.text.length).toBeLessThanOrEqual(160);
    expect(long.label.length).toBeLessThanOrEqual(80);
    expect(long.htmlHint.length).toBeLessThanOrEqual(180);
    expect(long.label).not.toContain('\n');
  });
  it('finds the outer HTML in the file, without running it', () => {
    expect(outerHtml(PAGE, 'body > h1:nth-of-type(1)')).toBe('<h1 id="title">Old</h1>');
    expect(outerHtml(PAGE, 'body > h2:nth-of-type(1)')).toBeNull();
    expect(outerHtml(PAGE, '###')).toBeNull();
    expect(outerHtml('<body><div>' + 'x'.repeat(20_000) + '</div></body>', 'div')!.length).toBeLessThanOrEqual(6100);
  });
});

describe('take file names', () => {
  it('sit beside their page and name it', () => {
    expect(takePath('home/index.html', 'ab12', 2)).toBe('home/index.take-ab12-2.html');
    expect(takeName('home/index.take-ab12-2.html')).toEqual({ base: 'home/index.html', batch: 'ab12', n: 2 });
    expect(takeName('index.html')).toBeNull();
  });
});

/** An engine with files in memory that records versions as the real one does. */
function world(options: { run?: (files: Map<string, string>, send: { text: string; options: SendOptions }) => void; sends?: boolean; storage?: Storage } = {}) {
  const files = new Map<string, string>([['index.html', PAGE]]);
  const versions = new Map<string, { id: string; version: number; content: string; source: string }[]>();
  const log: string[] = [];
  const sent: { text: string; options: SendOptions }[] = [];
  const of = (name: string) => versions.get(name) ?? versions.set(name, []).get(name)!;
  const record = (name: string, source: string) => {
    const kept = of(name);
    const content = files.get(name)!;
    if (kept.at(-1)?.content !== content) kept.push({ id: name + '-v' + (kept.length + 1), version: kept.length + 1, content, source });
    return kept.at(-1)!.version;
  };
  const engine: FrameWorkEngine = {
    files: async () => [...files.keys()].map((name): OdFile => ({ name, kind: 'html', size: 1, mtime: 1 })),
    fileText: async (_p, name) => files.get(name)!,
    fileRevision: async (_p, name) => of(name).at(-1)?.version ?? null,
    keepFileVersion: async (_p, name) => record(name, 'ai'),
    fileVersions: async (_p, name) => of(name).map((v): OdFileVersion => ({ id: v.id, version: v.version })),
    versionText: async (_p, name, id) => of(name).find((v) => v.id === id)!.content,
    async restoreVersion(_p, name, id) {
      log.push('restore ' + id);
      files.set(name, of(name).find((v) => v.id === id)!.content);
      return record(name, 'restore');
    },
    async writeFile(_p, name, content) {
      log.push('write ' + name);
      files.set(name, content);
    },
  };
  let run: ChatState['run'] = null;
  const chat = {
    state: () => ({ run }) as ChatState,
    async send(text: string, opts: SendOptions = {}) {
      sent.push({ text, options: opts });
      if (options.sends === false) return false;
      options.run?.(files, { text, options: opts });
      return true;
    },
    refresh: async () => void log.push('refresh'),
  };
  let n = 0;
  const work = createFrameWork('p', { engine, chat, newId: () => 'batch' + ++n, ...(options.storage ? { storage: options.storage } : {}) });
  return { work, files, versions, log, sent, setRunning: () => (run = { phase: 'working' } as ChatState['run']) };
}
const edited = (files: Map<string, string>) => files.set('index.html', PAGE.replace('Old', 'New'));

describe('a change to one element', () => {
  it('sends the CSS path and outer HTML, and offers Apply or Dismiss for the new draft', async () => {
    const w = world({ run: edited });
    expect(await w.work.edit('index.html', target, '  say New  ')).toBe(true);
    const { text, options } = w.sent[0]!;
    expect(text).toBe('Change the h1 “Old” in index.html: say New');
    expect(options.context).toContain('[spekin:edit]');
    expect(options.context).toContain('CSS path: body > h1:nth-of-type(1)');
    expect(options.context).toContain('<h1 id="title">Old</h1>');
    expect(options.context).toContain('Instruction: say New');
    expect(options.comments).toEqual([
      { id: 'batch1', order: 1, filePath: 'index.html', elementId: target.elementId, selector: target.selector, label: 'h1', comment: 'say New', currentText: 'Old', pagePosition: target.position, htmlHint: '<h1 id="title">' },
    ]);
    expect(w.work.state().pending['index.html']).toMatchObject({ before: { id: 'index.html-v1', version: 1 }, after: 2, instruction: 'say New' });
    expect(w.work.state().busy).toBeNull();
  });

  it('Dismiss restores the previous draft; Apply keeps the new one; neither accepts', async () => {
    const w = world({ run: edited });
    await w.work.edit('index.html', target, 'say New');
    await w.work.dismiss('index.html');
    expect(w.files.get('index.html')).toBe(PAGE);
    expect(w.work.state().pending).toEqual({});
    expect(w.log).toContain('restore index.html-v1');
    await w.work.edit('index.html', target, 'say New');
    w.work.apply('index.html');
    expect(w.files.get('index.html')).toContain('New');
    expect(w.work.state().pending).toEqual({});
  });

  it('does not undo later work: Dismiss is refused once the page moved on', async () => {
    const w = world({ run: edited });
    await w.work.edit('index.html', target, 'say New');
    w.files.set('index.html', PAGE.replace('Old', 'Newer'));
    w.versions.get('index.html')!.push({ id: 'x', version: 3, content: w.files.get('index.html')!, source: 'ai' });
    await w.work.dismiss('index.html');
    expect(w.files.get('index.html')).toContain('Newer');
    expect(w.work.state().problem).toMatch(/changed after this edit/);
    expect(w.work.state().pending).toEqual({});
  });

  it('says so when the agent changed nothing, and offers nothing to apply', async () => {
    const w = world();
    await w.work.edit('index.html', target, 'say New');
    expect(w.work.state().pending).toEqual({});
    expect(w.work.state().problem).toMatch(/did not change index.html/);
  });

  it('sends nothing while a run is going, with an empty instruction, or over an unreviewed edit', async () => {
    const w = world({ run: edited });
    expect(await w.work.edit('index.html', target, '   ')).toBe(false);
    await w.work.edit('index.html', target, 'say New');
    expect(await w.work.edit('index.html', target, 'again')).toBe(false);
    w.work.apply('index.html');
    w.setRunning();
    expect(await w.work.edit('index.html', target, 'again')).toBe(false);
    expect(w.sent).toHaveLength(1);
  });

  it('remembers an edit to review across a reload', async () => {
    const storage = memory();
    const w = world({ run: edited, storage });
    await w.work.edit('index.html', target, 'say New');
    const again = world({ storage });
    expect(again.work.state().pending['index.html']).toMatchObject({ after: 2 });
  });

  it('finishes an edit whose run ended while no page was watching', async () => {
    const storage = memory();
    storage.setItem('spk:frame-edits:p', JSON.stringify({ 'index.html': { path: 'index.html', label: 'h1', instruction: 'say New', before: { id: 'index.html-v1', version: 1 }, after: null } }));
    const w = world({ storage });
    w.versions.set('index.html', [{ id: 'index.html-v1', version: 1, content: PAGE, source: 'ai' }]);
    edited(w.files);
    await w.work.resume();
    expect(w.work.state().pending['index.html']).toMatchObject({ after: 2 });
  });
});

describe('takes of a page', () => {
  const writeTakes = (files: Map<string, string>, n: number) => {
    for (let i = 1; i <= n; i++) files.set('index.take-batch1-' + i + '.html', PAGE.replace('Old', 'Take ' + i));
  };
  it('asks for three takes by default, each its own file, and leaves the page alone', async () => {
    const w = world({ run: (files) => writeTakes(files, 3) });
    expect(await w.work.makeTakes('index.html', 3, 'bolder')).toBe(true);
    const { text, options } = w.sent[0]!;
    expect(text).toBe('Make 3 takes of index.html: bolder');
    expect(options.context).toContain('[spekin:takes]');
    for (const i of [1, 2, 3]) expect(options.context).toContain('- index.take-batch1-' + i + '.html');
    expect(w.files.get('index.html')).toBe(PAGE);
    expect(w.work.state()).toMatchObject({ problem: null, notice: '3 takes of index.html are ready to compare.' });
  });

  it('puts the page back when the agent changed it, and counts the takes that are missing', async () => {
    const w = world({
      run: (files) => {
        writeTakes(files, 2);
        edited(files);
      },
    });
    await w.work.makeTakes('index.html', 3, '');
    expect(w.files.get('index.html')).toBe(PAGE);
    expect(w.work.state().notice).toBe('2 of 3 takes of index.html were written. The agent also changed index.html; it was put back.');
  });

  it('holds the number of takes between 2 and 5', async () => {
    const w = world();
    await w.work.makeTakes('index.html', 40, '');
    await w.work.makeTakes('index.html', 0, '');
    expect(w.sent.map((s) => s.text)).toEqual(['Make 5 takes of index.html', 'Make 2 takes of index.html']);
    expect(w.work.state().problem).toMatch(/No take was written/);
  });

  it('picking a take makes it the next draft of the page and keeps the others', async () => {
    const w = world({ run: (files) => writeTakes(files, 3) });
    await w.work.makeTakes('index.html', 3, '');
    await w.work.pickTake('index.take-batch1-2.html');
    expect(w.files.get('index.html')).toContain('Take 2');
    expect([...w.files.keys()]).toHaveLength(4);
    expect(w.versions.get('index.html')!.map((v) => v.version)).toEqual([1, 2]);
    expect(w.work.state().notice).toBe('Take 2 is now draft r2 of index.html. The other takes are kept.');
    expect(w.log.at(-1)).toBe('refresh');
  });
});
