import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/globals.css';
import App from '@/App';
import { migratePoolsideStorage } from '@/lib/storageMigration';

// Before the first render, not in an effect: Home reads the saved session while
// it renders, so a migration that ran afterwards would miss it exactly once —
// on the load where it matters.
migratePoolsideStorage();

const rootElement = document.getElementById('root');

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  );

  // Service worker enables install + push. Registration failures (file://,
  // insecure contexts) are silently ignored — the app works without it.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    });
  }
}
