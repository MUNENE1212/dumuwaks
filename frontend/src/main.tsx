// First: configures zod before any schema module is evaluated
import './lib/zodConfig';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './store';
import { ThemeProvider } from './contexts/ThemeContext';
import App from './App';
import './index.css';

// A tab left open during a deploy asks for files that are gone. Load the new
// version once; if it fails again within a minute, let the error page show.
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('dumuwaks_reloaded') || 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem('dumuwaks_reloaded', String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </Provider>
  </React.StrictMode>
);

/**
 * Service Worker Registration
 * Registers the PWA service worker for offline functionality,
 * caching, and push notifications support.
 */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        console.log(
          '[PWA] Service Worker registered successfully:',
          registration.scope
        );

        // Check for updates periodically
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (newWorker) {
            newWorker.addEventListener('statechange', () => {
              if (
                newWorker.state === 'installed' &&
                navigator.serviceWorker.controller
              ) {
                // New version available, notify user
                console.log(
                  '[PWA] New version available. Refresh to update.'
                );
              }
            });
          }
        });
      })
      .catch((registrationError) => {
        console.error(
          '[PWA] Service Worker registration failed:',
          registrationError
        );
      });
  });
}
