// A share link opens the project only for someone who is signed in, and only to read.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { openShare } from '../data/frame-board';

export function ShareRoute() {
  const { token = '' } = useParams();
  const [message, setMessage] = useState('Opening the shared board…');

  useEffect(() => {
    let live = true;
    void (async () => {
      const me = await fetch('/__spekin/me', { cache: 'no-store' }).catch(() => null);
      if (me?.ok) {
        const body = (await me.json()) as { signedIn?: boolean };
        if (body.signedIn === false) {
          if (live) setMessage('Sign in to open this link.');
          return;
        }
      } else if (me && me.status === 401) {
        if (live) setMessage('Sign in to open this link.');
        return;
      }
      const grant = await openShare(token);
      if (!live) return;
      if (!grant?.read_only) {
        setMessage('This link does not open.');
        return;
      }
      const q = new URLSearchParams({ artifact: 'frames', share: token });
      if (grant.frame) q.set('frame', grant.frame);
      window.location.assign('/p/' + encodeURIComponent(grant.project_id) + '/design?' + q.toString());
    })();
    return () => {
      live = false;
    };
  }, [token]);

  return (
    <main className="sp-main" aria-label="Shared board">
      <p role="status">{message}</p>
    </main>
  );
}
