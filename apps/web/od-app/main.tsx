// Boots OpenDesign's own web app (vendor/open-design/apps/web, Apache-2.0) as Spekin's workspace pages.
// Same order as OpenDesign's app/layout.tsx and app/[[...slug]]/client-app.tsx. React here is OpenDesign's
// React 18 (vite-od.ts resolves it), not Spekin's React 19.
import { createRoot } from 'react-dom/client';
import '../../../vendor/open-design/apps/web/node_modules/@excalidraw/excalidraw/dist/prod/index.css';
import '../../../vendor/open-design/apps/web/src/index.css';
import '../../../vendor/open-design/apps/web/src/styles/home/index.css';
// OD-C16: after OpenDesign's stylesheets, so its rail stays usable at 1024 px.
import './rail-1024.css';
import { I18nProvider } from '../../../vendor/open-design/apps/web/src/i18n';
import { AnalyticsProvider } from '../../../vendor/open-design/apps/web/src/analytics/provider';
import { App } from '../../../vendor/open-design/apps/web/src/App';
import { installMacOnly } from './mac-only';
import { installLocalMedia } from './local-media';

// OD-A11: on another device, a link to an address of the computer that runs Spekin says so.
installMacOnly(window);
// OD-A13: preview pictures and clips come from this computer, never another one. Before anything draws.
installLocalMedia(window);

// OD-C12: tag OpenDesign's own calls to the engine, so the soft-delete guard in front of the /od proxy
// (od-app/projects-guard.ts) acts on these screens only. Spekin's own pages never send the header.
const SURFACE = 'x-spekin-surface';
const sameOriginOd = (u: string) => {
  try {
    const url = new URL(u, location.href);
    return url.origin === location.origin && url.pathname.startsWith('/od/');
  } catch {
    return false;
  }
};
const plainFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!sameOriginOd(url)) return plainFetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set(SURFACE, 'od');
  return plainFetch(input, { ...init, headers });
};

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <I18nProvider>
      <AnalyticsProvider>
        <App />
      </AnalyticsProvider>
    </I18nProvider>,
  );
}
