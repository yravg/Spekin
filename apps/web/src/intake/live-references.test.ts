// OD-A5, S28: the images a person adds, checked in the browser and sent to the server one by one.
import { describe, expect, it } from 'vitest';
import { settle } from '../planning/fakes.testutil';
import { MB, picked, reference, referencesWith, refused } from './fakes.testutil';
import { checkImage, referenceSrc } from './live-references';

const limits = { maxBytes: 10 * MB, maxPerBatch: 30 };
const states = (items: { name: string; status: string }[]) => items.map((i) => i.name + ' ' + i.status);

describe('what the browser refuses (OD-A5)', () => {
  it('accepts PNG, JPEG and WebP up to 10 MB and says why not for the rest', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(checkImage(picked('a', 10 * MB, type), limits)).toBeNull();
    expect(checkImage(picked('big.png', 10 * MB + 1), limits)).toBe('big.png is 10.1 MB; the limit is 10 MB per image.');
    expect(checkImage(picked('a.svg', 5, 'image/svg+xml'), limits)).toBe('a.svg is not a PNG, JPEG or WebP image.');
    expect(checkImage(picked('none.png', 0), limits)).toBe('none.png is empty.');
  });

  it('an address for a stored reference is on the engine, one segment at a time', () => {
    expect(referenceSrc('p 1', 'references/a b.png')).toBe('/od/api/projects/p%201/raw/references/a%20b.png');
  });
});

describe('removing and expiry (OD-A8)', () => {
  it('removes a reference through the server and lists what the server answers', async () => {
    const { references, server } = referencesWith([reference('a.png'), reference('b.png')]);
    await references.load();
    expect(await references.remove('references/a.png')).toBe(true);
    expect(server.removed).toEqual(['references/a.png']);
    expect(references.state().list.map((r) => r.name)).toEqual(['b.png']);
    expect(references.state()).toMatchObject({ removing: null, removeProblem: null });
  });

  it('keeps it and says why when it cannot be removed, one removal at a time', async () => {
    const { references, server } = referencesWith([reference('a.png'), reference('b.png')], { 'remove a.png': refused(502, 'the engine did not answer') });
    await references.load();
    const first = references.remove('references/a.png');
    expect(references.state().removing).toBe('references/a.png');
    expect(await references.remove('references/b.png')).toBe(false);
    expect(await first).toBe(false);
    expect(server.removed).toEqual(['references/a.png']);
    expect(references.state()).toMatchObject({ removing: null, removeProblem: 'references/a.png was not removed: the engine did not answer' });
    expect(references.state().list).toHaveLength(2);
    expect(await references.remove('references/a.png')).toBe(true);
    expect(references.state().removeProblem).toBeNull();
  });

  it('reads the list again on the next load, so the days left and expiry stay current', async () => {
    const { references, server } = referencesWith([reference('a.png'), reference('b.png', 'b-1', 9)]);
    await references.load();
    server.kept.shift();
    server.kept[0] = reference('b.png', 'b-1', 8);
    await references.load();
    expect(references.state().list.map((r) => [r.name, r.days_left])).toEqual([['b.png', 8]]);
    expect(references.state().keepDays).toBe(30);
  });

  it('never replaces the list with one read before a later change', async () => {
    const { references, server } = referencesWith([reference('a.png')]);
    await references.load();
    const real = server.server.list;
    let answer: () => void = () => {};
    let reads = 0;
    server.server.list = async (id) => {
      const view = await real(id);
      if (++reads === 1) await new Promise<void>((resolve) => (answer = resolve));
      return view;
    };
    const reading = references.load();
    await settle();
    await references.add([picked('new.png')]);
    answer();
    await reading;
    expect(references.state().list.map((r) => r.name)).toEqual(['a.png', 'new.png']);
  });
});

describe('adding images (OD-A5)', () => {
  it('lists the references the project has', async () => {
    const { references } = referencesWith([reference('old.png')]);
    await references.load();
    expect(references.state()).toMatchObject({ at: 'ready', consent: true });
    expect(references.state().list.map((r) => r.path)).toEqual(['references/old.png']);
  });

  it('sends the accepted files of a batch one by one with consent; a refused one is never sent', async () => {
    const { references, server } = referencesWith();
    await references.load();
    await references.add([picked('a.png'), picked('huge.png', 11 * MB), picked('b.png')]);
    expect(server.sent.map((r) => [r.name, r.batch, r.consent, r.content])).toEqual([
      ['a.png', 'batch-1', true, 'b64:a.png'],
      ['b.png', 'batch-1', true, 'b64:b.png'],
    ]);
    expect(states(references.state().items)).toEqual(['a.png added', 'huge.png refused', 'b.png added']);
    expect(references.state().items[1]!.reason).toMatch(/limit is 10 MB/);
    expect(references.state().list.map((r) => r.name)).toEqual(['a.png', 'b.png']);
  });

  it('takes at most 30 images of one batch', async () => {
    const { references, server } = referencesWith();
    await references.load();
    await references.add(Array.from({ length: 32 }, (_, i) => picked(i + '.png')));
    expect(server.sent).toHaveLength(30);
    const over = references.state().items.filter((i) => i.status === 'refused');
    expect(over.map((i) => i.name)).toEqual(['30.png', '31.png']);
    expect(over[0]!.reason).toBe('One batch holds at most 30 images.');
  });

  it('sends nothing without consent', async () => {
    const { references, server } = referencesWith();
    await references.load();
    references.setConsent(false);
    await references.add([picked('a.png')]);
    expect(server.sent).toEqual([]);
    expect(references.state().items).toEqual([]);
  });

  it("shows the server's refusal, offers Retry after a failure, and a retry adds nothing twice", async () => {
    const { references, server } = referencesWith([], { 'a.png': refused(502, 'the engine did not answer'), 'b.png': refused(422, 'only PNG, JPEG and WebP images are accepted') });
    await references.load();
    await references.add([picked('a.png'), picked('b.png'), picked('c.png')]);
    expect(states(references.state().items)).toEqual(['a.png failed', 'b.png refused', 'c.png added']);
    expect(references.state().items[0]!.reason).toBe('the engine did not answer');
    const [failed, no] = references.state().items;
    // A refusal is final; only a failure is sent again, in the same batch.
    await references.retry(no!.key);
    await references.retry(failed!.key);
    await settle();
    expect(server.sent.map((r) => r.name)).toEqual(['a.png', 'b.png', 'c.png', 'a.png']);
    expect(server.sent[3]!.batch).toBe('batch-1');
    expect(states(references.state().items)[0]).toBe('a.png added');
    expect(references.state().list.map((r) => r.name)).toEqual(['c.png', 'a.png']);
    references.dismiss(no!.key);
    expect(references.state().items).toHaveLength(2);
  });

  it("shows the server's message for an upload over its size cap (413)", async () => {
    const { references } = referencesWith([], { 'a.png': refused(413, 'an image can be at most 10 MB', 'payload_too_large') });
    await references.load();
    await references.add([picked('a.png')]);
    expect(references.state().items[0]).toMatchObject({ status: 'refused', reason: 'an image can be at most 10 MB' });
  });

  it('says when the list cannot be read, and reads it again', async () => {
    const { references, server } = referencesWith();
    const list = server.server.list;
    server.server.list = async () => {
      throw new Error('no answer');
    };
    await references.load();
    expect(references.state()).toMatchObject({ at: 'failed', failure: 'no answer' });
    server.server.list = list;
    await references.load();
    expect(references.state().at).toBe('ready');
  });
});
