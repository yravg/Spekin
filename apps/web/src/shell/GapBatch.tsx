// Item 103 on the Design board: add a frame from the screen, group frames, share read-only.
import { useEffect, useState } from 'react';
import {
  captureViewport,
  collapseGroup,
  groupFrames,
  loadBoard,
  moveGroup,
  renameGroup,
  shareLink,
  type DesignBoard,
  type FrameGroup,
} from '../data/frame-board';

type FrameRef = { path: string; title: string };

async function copyText(text: string) {
  const absolute = text.startsWith('http') ? text : window.location.origin + text;
  try {
    await navigator.clipboard.writeText(absolute);
  } catch {
    const area = document.createElement('textarea');
    area.value = absolute;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

export function GapBatch({
  projectId,
  frames,
  selected,
  canWrite,
  readSource,
  writeFile,
  onRefresh,
}: {
  projectId: string;
  frames: FrameRef[];
  selected: string;
  canWrite: boolean;
  readSource: (path: string) => Promise<string>;
  writeFile: (name: string, content: string) => Promise<void>;
  onRefresh: () => void;
}) {
  const [board, setBoard] = useState<DesignBoard | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = () => {
    void loadBoard(projectId).then(setBoard);
  };
  useEffect(() => {
    reload();
  }, [projectId]);

  useEffect(() => {
    const groups = board?.groups ?? [];
    for (const frame of document.querySelectorAll<HTMLElement>('[data-frame]')) {
      const path = frame.getAttribute('data-frame') ?? '';
      const group = groups.find((g) => g.paths.includes(path));
      frame.style.translate = group ? group.x + 'px ' + group.y + 'px' : '';
      const body = frame.querySelector<HTMLElement>('.can-fb');
      if (body) body.hidden = !!group?.collapsed;
    }
  });

  const say = (text: string) => setNote(text);

  const capture = async () => {
    setBusy(true);
    try {
      const path = selected || frames[0]?.path || '';
      const html = path
        ? await readSource(path)
        : '<p>Viewport ' + window.innerWidth + '×' + window.innerHeight + '</p>';
      const title = (frames.find((f) => f.path === path)?.title || 'Screen') + ' from screen';
      const made = await captureViewport(projectId, title, html, writeFile);
      say(made ? made + ' is in the next run.' : 'The screen could not be captured.');
      if (made) onRefresh();
      reload();
    } finally {
      setBusy(false);
    }
  };

  const group = async () => {
    const paths = picked.length ? picked : frames.map((f) => f.path);
    const made = await groupFrames(projectId, paths);
    say(made ? 'Grouped ' + made.paths.length + ' frames.' : 'Those frames could not be grouped.');
    setPicked([]);
    reload();
  };

  const share = async (scope: 'project' | 'frame') => {
    const href = await shareLink(projectId, scope, scope === 'frame' ? selected || frames[0]?.path : undefined);
    if (!href) {
      say('The share link could not be made.');
      return;
    }
    await copyText(href);
    say('Read-only link copied. It opens only for someone who is signed in.');
    reload();
  };

  const patch = (next: FrameGroup) => {
    setBoard((now) => (now ? { ...now, groups: now.groups.map((g) => (g.id === next.id ? next : g)) } : now));
  };

  return (
    <div className="ap-gap-batch" data-feature="F103">
      {canWrite ? (
        <div className="ap-gap-actions">
          <button type="button" className="sp-btn ghost sm" disabled={busy} data-does="Captures the live viewport into a new design frame and includes it in the next run" onClick={() => void capture()}>
            Add frame from screen
          </button>
          <button type="button" className="sp-btn ghost sm" disabled={!frames.length} data-does="Groups the ticked frames so they rename, collapse and move together" onClick={() => void group()}>
            Group frames
          </button>
          <button type="button" className="sp-btn ghost sm" data-does="Copies a read-only link for this project. It opens only when the viewer is signed in" onClick={() => void share('project')}>
            Share project
          </button>
          <button type="button" className="sp-btn ghost sm" disabled={!frames.length} data-does="Copies a read-only link for the selected frame" onClick={() => void share('frame')}>
            Share frame
          </button>
        </div>
      ) : (
        <p className="ap-gap-readonly" role="status">
          This link is read-only.
        </p>
      )}
      {frames.length && canWrite ? (
        <div className="ap-gap-pick" role="group" aria-label="Frames to group">
          {frames.map((f) => (
            <label key={f.path}>
              <input
                type="checkbox"
                checked={picked.includes(f.path)}
                onChange={() => setPicked((now) => (now.includes(f.path) ? now.filter((p) => p !== f.path) : [...now, f.path]))}
              />
              {f.title}
            </label>
          ))}
        </div>
      ) : null}
      {(board?.groups ?? []).map((g) => (
        <div key={g.id} className="ap-gap-group" data-group={g.id}>
          {canWrite ? (
            <input
              aria-label={'Name of ' + g.name}
              data-does={'Renames ' + g.name}
              defaultValue={g.name}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== g.name) void renameGroup(projectId, g.id, name).then(() => reload());
              }}
            />
          ) : (
            <b>{g.name}</b>
          )}
          <button type="button" aria-pressed={g.collapsed} data-does={g.collapsed ? 'Expands the group so its frames show' : 'Collapses the group so its frames hide'} onClick={() => void collapseGroup(projectId, g.id, !g.collapsed).then(() => reload())}>
            {g.collapsed ? 'Expand' : 'Collapse'}
          </button>
          {canWrite ? (
            <>
              <button type="button" aria-label={'Move ' + g.name + ' left'} data-does={'Moves every frame in ' + g.name + ' left'} onClick={() => void moveGroup(projectId, g.id, -24, 0).then((n) => n && patch(n))}>
                ←
              </button>
              <button type="button" aria-label={'Move ' + g.name + ' right'} data-does={'Moves every frame in ' + g.name + ' right'} onClick={() => void moveGroup(projectId, g.id, 24, 0).then((n) => n && patch(n))}>
                →
              </button>
              <button type="button" aria-label={'Move ' + g.name + ' up'} data-does={'Moves every frame in ' + g.name + ' up'} onClick={() => void moveGroup(projectId, g.id, 0, -24).then((n) => n && patch(n))}>
                ↑
              </button>
              <button type="button" aria-label={'Move ' + g.name + ' down'} data-does={'Moves every frame in ' + g.name + ' down'} onClick={() => void moveGroup(projectId, g.id, 0, 24).then((n) => n && patch(n))}>
                ↓
              </button>
            </>
          ) : null}
          <span>{g.paths.length} frames</span>
        </div>
      ))}
      {board?.pending.length ? <p role="status">Next run includes {board.pending.join(', ')}.</p> : null}
      {note ? <p role="status">{note}</p> : null}
    </div>
  );
}
