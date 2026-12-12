import type { ReactNode } from 'react';
import type { StageId } from '../data/source';
import { DeviceIcon, type DeviceIconName } from './DeviceIcon';

// The parts of T01 that the sample shell (ResponsiveProjectShell) and the live shell
// (LiveMobileShell, card OD-A9) both draw, so the two cannot drift apart.

export type MobileTab = 'frames' | 'style' | 'review' | 'handoff';

export const TABS: [MobileTab, string, DeviceIconName, string][] = [
  ['frames', 'Frames', 'grid', 'Shows the frame list and the single-frame viewer; a tab never approves anything'],
  ['style', 'Style', 'palette', 'Shows the learned style of accepted frames (S30); a tab never approves anything'],
  ['review', 'Review', 'req', 'Shows the review queue: findings, compare, apply and dismiss; a tab never approves anything'],
  ['handoff', 'Hand off', 'download', 'Shows the hand-off bundle of accepted revisions only; a tab never approves anything'],
];

/** The workspace tabs (F344): under the app bar on a tablet, at the bottom on a phone. */
export function MobileTabs({ tier, current, waiting, onSelect }: { tier: 'tablet' | 'phone'; current: MobileTab | null; waiting: number; onSelect: (tab: MobileTab) => void }) {
  return (
    <div className={tier === 'tablet' ? 'mod-t4' : 'mod-tb'} role="tablist" aria-label="Frame workspace">
      {TABS.map(([id, label, icon, does]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-current={current === id ? 'page' : undefined}
          data-does={does}
          data-feature="F344"
          onClick={() => onSelect(id)}
        >
          <DeviceIcon name={icon} size={tier === 'tablet' ? 18 : 22} />
          {label}
          {id === 'review' && waiting > 0 ? <span className="bd">{waiting}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A bottom sheet with a grabber and a scrim, in place of popovers and menus on touch (F353). */
export function Sheet({ label, feature, className, onClose, children }: { label: string; feature: string; className?: string; onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div className="mod-scrim" onClick={onClose} />
      <div className={'mod-sh mod-r' + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={label} data-feature={feature}>
        <div className="mod-grab" />
        {children}
      </div>
    </>
  );
}

/** The eight stages as a sheet (F356). */
export function StageSheet({
  stages,
  current,
  onSwitch,
  onClose,
  children,
}: {
  stages: { id: StageId; n: string; name: string; text: string }[];
  current: StageId;
  onSwitch: (id: StageId) => void;
  onClose: () => void;
  /** More rows under the stages. */
  children?: ReactNode;
}) {
  return (
    <Sheet label="Stages" feature="F356" onClose={onClose}>
      <h4>Stages</h4>
      {stages.map((s) => (
        <button
          key={s.id}
          type="button"
          className="mod-sa"
          aria-current={s.id === current ? 'page' : undefined}
          data-does={'Switches to the ' + s.name + ' stage in place; never approves anything'}
          data-feature="F356"
          onClick={() => {
            onSwitch(s.id);
            onClose();
          }}
        >
          <span>
            {s.n}. {s.name}
          </span>
          <small>{s.text}</small>
        </button>
      ))}
      {children}
      <div className="btns">
        <button type="button" className="mod-b ghost grow" data-does="Closes the stage sheet without switching" data-feature="F356" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
