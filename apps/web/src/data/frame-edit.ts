// Changing a page of a real project (card OD-A4): one element at a time (S32), and takes of a page
// (S31). Both are ordinary design runs of the project's chat (chat.ts), with instructions for the
// agent about the one message. What a run writes is a draft: the person keeps it or puts the
// previous draft back, and nothing here accepts anything. Framework-free; sample mode never calls it.
import { liveChat, type LiveChat } from './chat';
import type { OdCommentAttachment, OdRunClient } from './od-run';
import { odRunClient } from './od-run';
import { takeName, takePath } from './takes';

export type FrameWorkEngine = Pick<OdRunClient, 'files' | 'fileText' | 'fileRevision' | 'keepFileVersion' | 'fileVersions' | 'versionText' | 'restoreVersion' | 'writeFile'>;

/** An element the person clicked in a preview. */
export interface PickedElement {
  /** A CSS path from the body of the page. */
  selector: string;
  elementId: string;
  /** The tag, with its first classes. */
  label: string;
  text: string;
  /** The opening tag. */
  htmlHint: string;
  position: { x: number; y: number; width: number; height: number };
}

const OUTER_MAX = 6_000;
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * One "od:comment-target" message of the engine's selection bridge (the preview's own script). The
 * page runs in the same frame, so it can send this too: only bounded plain text is kept, and the
 * person still writes the instruction and presses Send.
 */
export function readTarget(data: unknown): PickedElement | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'od:comment-target' || d.freePin) return null;
  const selector = line(d.domSelector, 600) || line(d.selector, 600);
  const at = typeof d.position === 'object' && d.position !== null ? (d.position as Record<string, unknown>) : null;
  if (!selector || !at) return null;
  const size = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);
  return {
    selector,
    elementId: line(d.elementId, 600) || selector,
    label: line(d.label, 80) || 'element',
    text: line(d.text, 160),
    htmlHint: line(d.htmlHint, 180),
    position: { x: size(at.x), y: size(at.y), width: size(at.width), height: size(at.height) },
  };
}

/** The element's HTML in the page as written, read without running anything; null when it is not there. */
export function outerHtml(source: string, selector: string): string | null {
  try {
    const found = new DOMParser().parseFromString(source, 'text/html').querySelector(selector);
    if (!found) return null;
    const html = found.outerHTML;
    return html.length > OUTER_MAX ? html.slice(0, OUTER_MAX) + '\n<!-- cut: the element is longer -->' : html;
  } catch {
    return null;
  }
}

/** An edit the person has not answered with Apply or Dismiss yet. */
export interface PendingEdit {
  path: string;
  label: string;
  instruction: string;
  /** The draft before the run: Dismiss restores it. */
  before: { id: string; version: number };
  /** The draft the run made; null while its run is going. */
  after: number | null;
}

export interface FrameWorkState {
  pending: Record<string, PendingEdit>;
  busy: 'edit' | 'takes' | 'dismiss' | 'pick' | null;
  problem: string | null;
  /** What the last action did, in words. */
  notice: string | null;
}

export interface FrameWork {
  state(): FrameWorkState;
  subscribe(listener: () => void): () => void;
  /** Runs one message about one element. False when nothing was sent. */
  edit(path: string, element: PickedElement, instruction: string): Promise<boolean>;
  /** Keeps the new draft. */
  apply(path: string): void;
  /** Puts the draft from before the edit back. */
  dismiss(path: string): Promise<void>;
  /** Runs one message that writes `count` takes of a page into their own files. */
  makeTakes(path: string, count: number, note: string): Promise<boolean>;
  /** Makes a take the next draft of its page; the take files stay. */
  pickTake(take: string): Promise<void>;
  /** Closes edits whose run ended while no page was watching. */
  resume(): Promise<void>;
}

export interface FrameWorkOptions {
  engine: FrameWorkEngine;
  chat: Pick<LiveChat, 'state' | 'send' | 'refresh'>;
  /** Where edits to answer are remembered over a reload. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  newId?: () => string;
}

export const TAKES = { min: 2, max: 5, usual: 3 } as const;
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

function editContext(path: string, element: PickedElement, html: string, instruction: string): string {
  return [
    '[spekin:edit]',
    'This message is about one element of the page `' + path + '`. Change only that element. Keep every other part of the page, and every other file, exactly as it is.',
    'File: ' + path,
    'CSS path: ' + element.selector,
    'Outer HTML:',
    '```html',
    html,
    '```',
    'Instruction: ' + instruction,
  ].join('\n');
}

function takesContext(path: string, files: string[], note: string): string {
  return [
    '[spekin:takes]',
    'Write ' + files.length + ' different takes of the page `' + path + '`. Each take is a complete, working page in its own new file, next to the original, and differs clearly from the others.',
    'Do not change `' + path + '` or any other file.',
    'Page: ' + path,
    'Files to write:',
    ...files.map((f) => '- ' + f),
    ...(note ? ['What to try: ' + note] : []),
  ].join('\n');
}

export function createFrameWork(projectId: string, options: FrameWorkOptions): FrameWork {
  const { engine, chat, storage, newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 8) } = options;
  const key = 'spk:frame-edits:' + projectId;

  const remembered = (): Record<string, PendingEdit> => {
    try {
      const kept = JSON.parse(storage?.getItem(key) ?? '{}') as Record<string, PendingEdit>;
      return Object.fromEntries(Object.entries(kept).filter(([, p]) => typeof p?.path === 'string' && typeof p.before?.id === 'string' && typeof p.before.version === 'number'));
    } catch {
      return {};
    }
  };

  let state: FrameWorkState = { pending: remembered(), busy: null, problem: null, notice: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<FrameWorkState>) => {
    state = { ...state, ...patch };
    if (patch.pending) {
      try {
        storage?.setItem(key, JSON.stringify(state.pending));
      } catch {
        // Without storage the edit is only remembered while the page lives.
      }
    }
    for (const listener of listeners) listener();
  };
  const keep = (path: string, edit: PendingEdit | null) => {
    const { [path]: _, ...rest } = state.pending;
    set({ pending: edit ? { ...rest, [path]: edit } : rest });
  };

  const free = () => state.busy === null && !chat.state().run;
  async function during(busy: NonNullable<FrameWorkState['busy']>, work: () => Promise<boolean>): Promise<boolean> {
    set({ busy, problem: null, notice: null });
    try {
      return await work();
    } catch (error) {
      set({ problem: said(error) + (/[.!?]$/.test(said(error)) ? '' : '.') });
      return false;
    } finally {
      set({ busy: null });
    }
  }

  /** The draft a page holds now, kept as a version so it can be put back. */
  async function draftNow(path: string) {
    const version = await engine.keepFileVersion(projectId, path);
    const found = (await engine.fileVersions(projectId, path)).find((v) => v.version === version);
    if (!found) throw new Error('The engine kept no version of ' + path);
    return { id: found.id, version };
  }

  /** After an edit's run: offer the new draft, or say that nothing changed. */
  async function finish(pending: PendingEdit) {
    const [was, is] = await Promise.all([engine.versionText(projectId, pending.path, pending.before.id), engine.fileText(projectId, pending.path)]);
    if (was === is) {
      keep(pending.path, null);
      set({ problem: 'The agent did not change ' + pending.path + '. Say what should be different and send again.' });
      return;
    }
    const after = await engine.keepFileVersion(projectId, pending.path);
    keep(pending.path, { ...pending, after });
    await chat.refresh();
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async edit(path, element, instruction) {
      const words = instruction.trim().replace(/\s+/g, ' ');
      if (!words || !free() || state.pending[path]) return false;
      return during('edit', async () => {
        const before = await draftNow(path);
        const html = outerHtml(await engine.fileText(projectId, path), element.selector) ?? element.htmlHint;
        const pending: PendingEdit = { path, label: element.label, instruction: words, before, after: null };
        keep(path, pending);
        const comment: OdCommentAttachment = {
          id: newId(),
          order: 1,
          filePath: path,
          elementId: element.elementId,
          selector: element.selector,
          label: element.label,
          comment: words,
          currentText: element.text,
          pagePosition: element.position,
          htmlHint: element.htmlHint,
        };
        const named = element.label + (element.text ? ' “' + (element.text.length > 40 ? element.text.slice(0, 39) + '…' : element.text) + '”' : '');
        const sent = await chat.send('Change the ' + named + ' in ' + path + ': ' + words, { context: editContext(path, element, html, words), comments: [comment] });
        if (!sent) {
          keep(path, null);
          return false;
        }
        await finish(pending);
        return true;
      });
    },
    apply(path) {
      const edit = state.pending[path];
      if (!edit || state.busy) return;
      keep(path, null);
      set({ problem: null, notice: 'Kept draft r' + edit.after + ' of ' + path + '. It is still a draft until you accept it.' });
    },
    async dismiss(path) {
      const edit = state.pending[path];
      if (!edit || !free()) return;
      await during('dismiss', async () => {
        const now = await engine.fileRevision(projectId, path);
        if (edit.after !== null && now !== edit.after) {
          keep(path, null);
          throw new Error(path + ' changed after this edit, so it was not put back. Compare the drafts in Compare');
        }
        const restored = await engine.restoreVersion(projectId, path, edit.before.id);
        keep(path, null);
        set({ notice: 'Dismissed. ' + path + ' is as before the edit, as draft r' + restored + '.' });
        await chat.refresh();
        return true;
      });
    },
    async makeTakes(path, count, note) {
      if (!free()) return false;
      const n = Math.min(TAKES.max, Math.max(TAKES.min, Number.isFinite(count) ? Math.round(count) : TAKES.usual));
      const words = note.trim().replace(/\s+/g, ' ');
      return during('takes', async () => {
        const before = await draftNow(path);
        const source = await engine.fileText(projectId, path);
        const batch = newId();
        const wanted = Array.from({ length: n }, (_, i) => takePath(path, batch, i + 1));
        if (!(await chat.send('Make ' + n + ' takes of ' + path + (words ? ': ' + words : ''), { context: takesContext(path, wanted, words) }))) return false;
        const there = new Set((await engine.files(projectId)).map((f) => f.name));
        const written = wanted.filter((f) => there.has(f)).length;
        // The page stays as it is until the person picks a take.
        const changed = (await engine.fileText(projectId, path)) !== source;
        if (changed) await engine.restoreVersion(projectId, path, before.id);
        await chat.refresh();
        const back = changed ? ' The agent also changed ' + path + '; it was put back.' : '';
        if (!written) set({ problem: 'No take was written. Send the request again, or choose another agent on Models and usage.' + back });
        else set({ notice: (written === n ? n + ' takes of ' + path + ' are ready to compare.' : written + ' of ' + n + ' takes of ' + path + ' were written.') + back });
        return true;
      });
    },
    async pickTake(take) {
      const name = takeName(take);
      if (!name || !free()) return;
      await during('pick', async () => {
        const content = await engine.fileText(projectId, take);
        // The draft the take replaces stays among the versions.
        await engine.keepFileVersion(projectId, name.base);
        await engine.writeFile(projectId, name.base, content);
        const version = await engine.keepFileVersion(projectId, name.base);
        keep(name.base, null);
        set({ notice: 'Take ' + name.n + ' is now draft r' + version + ' of ' + name.base + '. The other takes are kept.' });
        await chat.refresh();
        return true;
      });
    },
    async resume() {
      if (!free()) return;
      for (const edit of Object.values(state.pending)) {
        if (edit.after !== null) continue;
        await during('edit', async () => {
          await finish(edit);
          return true;
        });
      }
    },
  };
}

// ── The app's own ──

const works = new Map<string, FrameWork>();
/** One per project for as long as the page lives, like its chat. */
export function frameWork(projectId: string, chat: LiveChat = liveChat(projectId)): FrameWork {
  let work = works.get(projectId);
  if (!work) {
    const storage = typeof localStorage === 'undefined' ? undefined : localStorage;
    work = createFrameWork(projectId, { engine: odRunClient, chat, ...(storage ? { storage } : {}) });
    works.set(projectId, work);
  }
  return work;
}
