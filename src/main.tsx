import { createRoot } from 'react-dom/client';
import './theme'; // applies the saved light/dark choice before the first render
import App from './App';
import { initBackGesture } from './backGesture';
import { requestPersistentStorage } from './db';

// autoUpdate: a new service worker activates and the page reloads on its own.
// Besides the check on launch, look for updates whenever the app returns to the
// foreground (Android keeps PWAs alive in the background). The running timer is
// stored as a start timestamp in IndexedDB, so a reload never affects it.
// Not in the build bundled inside the Android app (`--mode app`): the APK is the update.
if (import.meta.env.MODE !== 'app') {
  import('virtual:pwa-register').then(({ registerSW }) =>
    registerSW({
      immediate: true,
      onRegisteredSW(_url, registration) {
        if (!registration) return;
        const check = () => {
          if (navigator.onLine) registration.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      },
    }),
  );
}
requestPersistentStorage();

initBackGesture(); // Android back closes dialogs in the PWA too

createRoot(document.getElementById('root')!).render(<App />);
