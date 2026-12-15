import type { KeyboardEvent } from 'react';
import type { SampleModel } from '../data/source';
import { Icon } from '../ui/Icon';
import { IconBtn } from '../ui/Button';

// Mirrors kit.mjs composer(ph). Model source picker (F107), attach/mention/send (F106, F114).
export function Composer(props: {
  placeholder: string;
  draft: string;
  model: SampleModel;
  onDraftChange: (value: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Left out where nothing can be attached or mentioned yet (live mode). */
  onAttach?: () => void;
  onMention?: () => void;
  onOpenModel: () => void;
  onSend: () => void;
  /** While a run goes on, or with nothing to send. */
  sendDisabled?: boolean | undefined;
  /** Human-readable explanation when Send is disabled (live mode). */
  sendReason?: string | undefined;
  /** Shows `sendReason` visibly below the composer row when Send is blocked by a condition other than an empty draft. */
  showSendReason?: boolean | undefined;
}) {
  const { placeholder, draft, model, onDraftChange, onKeyDown, onAttach, onMention, onOpenModel, onSend, sendDisabled, sendReason, showSendReason } = props;
  return (
    <div className="sp-comp">
      <div className="ta ap-ta-wrap">
        <span className="ap-ta-ph" aria-hidden="true">
          {draft || placeholder}
        </span>
        <textarea
          className="ap-ta-input"
          aria-label="Message composer"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="row">
        {onAttach ? (
          <IconBtn
            icon="plus"
            label="Attach a file"
            does="Attaches a PNG, JPEG or WebP the user picked; nothing is read without a file choice"
            size={15}
            sm
            feature="F114"
            onClick={onAttach}
          />
        ) : null}
        {onMention ? (
          <IconBtn
            icon="at"
            label="Mention an artifact"
            does="Inserts an artifact reference and adds it to the context list"
            size={15}
            sm
            feature="F106"
            onClick={onMention}
          />
        ) : null}
        <button
          type="button"
          className="sp-model"
          data-does="Opens the model source picker: Hosted, BYOK, Local agent (deferred); provider, model, limits, billing source"
          data-feature="F107"
          onClick={onOpenModel}
        >
          <span className="src">{model.source}</span>
          {model.name}
          <Icon name="chev" size={12} />
        </button>
        <span className="sp-est" title={model.source === 'Local' ? "Local CLI runs use your agent's own plan — 0 Spekin credits charged" : 'Estimated cost range for this run'}>
          {model.est}
        </span>
        <button
          type="button"
          className="sp-send"
          aria-label="Send"
          title={sendDisabled && sendReason ? sendReason : undefined}
          data-send-blocked={sendDisabled && sendReason ? sendReason : undefined}
          data-does="Sends the message with exactly the listed context; a paid run reserves its maximum first"
          data-feature="F114"
          disabled={sendDisabled || undefined}
          onClick={onSend}
        >
          <Icon name="up" size={15} stroke={2} />
        </button>
      </div>
      {sendDisabled && showSendReason && sendReason ? (
        <div className="sp-send-hint" role="status" data-send-reason="">
          {sendReason}
        </div>
      ) : null}
    </div>
  );
}
