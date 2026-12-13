import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChatImage } from '../data/chat';
import { odRawUrl } from '../data/od-run';

// Finding 14 (13 Dec 2026): the images uploaded to a project, shown on the Design board under the
// frames and in the phone and tablet frame lists, with one viewer.

/** Copy text, with the textarea fallback a plain HTTP address needs. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Falls through to the textarea.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand('copy');
  } catch {
    done = false;
  }
  area.remove();
  return done;
}

const kb = (size: number) => (size < 1024 * 1024 ? Math.max(1, Math.round(size / 1024)) + ' KB' : (size / (1024 * 1024)).toFixed(1) + ' MB');

/**
 * Images uploaded to the project (finding 14): files, not frames. Each shows small with its name and
 * folder; opening one shows it whole with its path to copy. Pairing an image with a frame is S73
 * (F700), held for the owner: nothing here makes a pair.
 */
export function ProjectImages({ images, projectId, inList = false }: { images: ChatImage[]; projectId: string; /** In a phone or tablet list, not under the board. */ inList?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  const shown = images.find((i) => i.path === open) ?? null;
  const src = (i: ChatImage) => odRawUrl(projectId, i.path, i.mtime);
  const close = () => {
    setOpen(null);
    setCopied('');
  };
  return (
    <section className={'ap-live-images' + (inList ? ' in-list' : '')} aria-label="Images in this project">
      <div className="ap-live-images-h">
        <b>Images</b>
        <span>
          {images.length === 1 ? '1 file' : images.length + ' files'} · uploaded to this project, not frames
        </span>
      </div>
      <div className="ap-live-images-grid">
        {images.map((i) => (
          <button
            key={i.path}
            type="button"
            className="ap-live-image"
            aria-label={'Open image ' + i.path}
            aria-pressed={i.path === open}
            data-image={i.path}
            data-does={'Shows ' + i.path + ' whole, with its path to copy'}
            onClick={() => {
              setOpen(i.path);
              setCopied('');
            }}
          >
            <span className="th">
              <img src={src(i)} alt="" loading="lazy" />
            </span>
            <span className="nm">{i.name}</span>
            <span className="fd">{i.folder ? i.folder + '/' : 'project top'}</span>
          </button>
        ))}
      </div>
      {/* Over the whole window: the board clips anything fixed inside it. */}
      {shown ? createPortal(
        <div
          className="ap-live-imgview"
          role="dialog"
          aria-label={'Image ' + shown.path}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <div className="hd">
            <b>{shown.name}</b>
            <code>{shown.path}</code>
            <span className="t">{kb(shown.size)}</span>
            <span className="can-fill" />
            <button
              type="button"
              className="sp-btn ghost sm"
              autoFocus
              data-does={'Copies the path ' + shown.path + ', as a page refers to it'}
              onClick={() => void copyText(shown.path).then((done) => setCopied(done ? 'yes' : 'no'))}
            >
              {copied === 'yes' ? 'Path copied' : 'Copy path'}
            </button>
            <a className="sp-btn ghost sm" href={src(shown)} target="_blank" rel="noreferrer" data-does={'Opens ' + shown.path + ' by itself in a new tab'}>
              Open
            </a>
            <button type="button" className="sp-btn ghost sm" data-does="Closes the image" onClick={close}>
              Close
            </button>
          </div>
          {copied === 'no' ? (
            <p className="ap-live-pickhint bad" role="alert">
              The path could not be copied here. Select it above and copy it.
            </p>
          ) : null}
          <div className="bd">
            <img src={src(shown)} alt={shown.path} />
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  );
}
