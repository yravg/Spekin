// Boots OpenDesign's own web app (vendor/open-design/apps/web, Apache-2.0) as Spekin's workspace pages.
// Same order as OpenDesign's app/layout.tsx and app/[[...slug]]/client-app.tsx. React here is OpenDesign's
// React 18 (vite-od.ts resolves it), not Spekin's React 19.
import { createRoot } from 'react-dom/client';
import '../../../vendor/open-design/apps/web/node_modules/@excalidraw/excalidraw/dist/prod/index.css';
import '../../../vendor/open-design/apps/web/src/index.css';
import '../../../vendor/open-design/apps/web/src/styles/home/index.css';
import { I18nProvider } from '../../../vendor/open-design/apps/web/src/i18n';
import { AnalyticsProvider } from '../../../vendor/open-design/apps/web/src/analytics/provider';
import { App } from '../../../vendor/open-design/apps/web/src/App';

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
