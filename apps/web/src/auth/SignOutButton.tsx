import { useState } from 'react';
import { Icon } from '../ui/Icon';
import { useSession } from './scope';

// S62 self-service sign-out control for remote (tailnet) sessions. Renders nothing on this computer
// (local: true) or in sample mode, so local and canvas screens stay untouched.

export function SignOutButton({
  variant = 'desktop',
  showEmail = false,
  onSignedOut,
}: {
  variant?: 'desktop' | 'mobile' | 'sheet';
  showEmail?: boolean;
  onSignedOut?: () => void;
}) {
  const { local, signedIn, email, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  if (local || !signedIn) return null;

  const handleClick = () => {
    if (busy) return;
    setBusy(true);
    void signOut().finally(() => {
      setBusy(false);
      onSignedOut?.();
    });
  };

  if (variant === 'sheet') {
    return (
      <button
        type="button"
        className="mod-sa"
        disabled={busy}
        data-sign-out=""
        data-does="Signs out of Spekin on this device and returns to the sign-in screen"
        data-feature="F656"
        onClick={handleClick}
      >
        <span>{busy ? 'Signing out…' : 'Sign out'}</span>
        {email ? <small>{email}</small> : null}
      </button>
    );
  }

  if (variant === 'mobile') {
    return (
      <button
        type="button"
        className="mod-chb"
        disabled={busy}
        aria-label={email ? `Sign out (${email})` : 'Sign out'}
        title={email ? `Signed in as ${email}` : 'Sign out'}
        data-sign-out=""
        data-does="Signs out of Spekin on this device and returns to the sign-in screen"
        data-feature="F656"
        onClick={handleClick}
      >
        <Icon name="logOut" size={15} />
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    );
  }

  return (
    <>
      {showEmail && email ? (
        <span className="sp-chip" data-session-email="" title={`Signed in as ${email}`}>
          {email}
        </span>
      ) : null}
      <button
        type="button"
        className="sp-btn plain sm"
        disabled={busy}
        aria-label={email ? `Sign out (${email})` : 'Sign out'}
        title={email ? `Signed in as ${email} · Sign out` : 'Sign out'}
        data-sign-out=""
        data-does="Signs out of Spekin on this device and returns to the sign-in screen"
        data-feature="F656"
        onClick={handleClick}
      >
        <Icon name="logOut" size={14} />
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </>
  );
}
