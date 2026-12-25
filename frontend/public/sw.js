/**
 * DumuWaks service worker: keeps images and fonts, and handles push.
 *
 * It never stores API responses. They belong to whoever is logged in (bookings,
 * messages, ID photos) and the next person on a shared phone could read them.
 * It never stores the page itself either: a stored index.html keeps asking for
 * files that the next deploy removed.
 */

importScripts('https://storage.googleapis.com/workbox-cdn/releases/7.0.0/workbox-sw.js');

const { registerRoute } = workbox.routing;
const { CacheFirst } = workbox.strategies;
const { ExpirationPlugin } = workbox.expiration;
const { CacheableResponsePlugin } = workbox.cacheableResponse;

const CACHES = {
  images: 'images-cache-v2',
  googleFonts: 'google-fonts-cache-v1',
  gstaticFonts: 'gstatic-fonts-cache-v1',
};

// ============================================
// STATIC ASSET CACHING
// ============================================

// Images - CacheFirst (static assets, long-lived)
registerRoute(
  ({ url }) => !url.pathname.startsWith('/api/') && /\.(?:png|jpg|jpeg|svg|gif|webp|ico)$/i.test(url.pathname),
  new CacheFirst({
    cacheName: CACHES.images,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 200,
        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  }),
  'GET'
);

// Google Fonts Stylesheets - CacheFirst
registerRoute(
  /^https:\/\/fonts\.googleapis\.com\//i,
  new CacheFirst({
    cacheName: CACHES.googleFonts,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 365 * 24 * 60 * 60, // 1 year
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  }),
  'GET'
);

// Google Fonts Files - CacheFirst
registerRoute(
  /^https:\/\/fonts\.gstatic\.com\//i,
  new CacheFirst({
    cacheName: CACHES.gstaticFonts,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 365 * 24 * 60 * 60, // 1 year
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  }),
  'GET'
);

// ============================================
// SERVICE WORKER LIFECYCLE EVENTS
// ============================================

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  // Older versions stored private API responses and the page: delete all of it
  const keep = (name) => Object.values(CACHES).includes(name);
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => !keep(n)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  // Only this site's own pages may tell the worker to take over
  if (event.origin && event.origin !== self.location.origin) return;
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Background sync for offline functionality (future enhancement)
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-bookings') {
    console.log('[Service Worker] Syncing bookings...');
    // Future: Implement background sync for offline bookings
  }
});

// Push notifications (future enhancement)
self.addEventListener('push', (event) => {
  if (event.data) {
    const data = event.data.json();
    const options = {
      body: data.body,
      icon: '/favicons/android-chrome-192x192.png',
      badge: '/favicons/favicon-96x96.png',
      vibrate: [100, 50, 100],
      data: {
        url: data.url || '/',
      },
    };

    event.waitUntil(
      self.registration.showNotification(data.title || 'Dumu Waks', options)
    );
  }
});

// Notification click handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((clientList) => {
      const url = event.notification.data.url;
      // Focus existing window or open new one
      for (const client of clientList) {
        if (client.url === url && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(url);
      }
    })
  );
});
