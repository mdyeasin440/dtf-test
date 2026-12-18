import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;

    // Check for newly published versions when returning to the installed app
    const checkForUpdates = () => {
      if (document.visibilityState === 'visible') {
        registration.update().catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', checkForUpdates);
    window.addEventListener('focus', checkForUpdates);

    // Periodic background update check every 30 minutes
    window.setInterval(() => {
      registration.update().catch(() => {});
    }, 30 * 60 * 1000);
  },
  onNeedRefresh() {
    // Apply newly published version while keeping localStorage data and presets intact
    updateSW(true);
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
