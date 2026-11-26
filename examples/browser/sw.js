/*
 * Copyright (c) 2026 Mani Weber
 * SPDX-License-Identifier: MIT
 *
 * The plugin built on the front page has no address — its files exist only in the page. The front page puts them into
 * a cache under live/, and this worker answers requests for live/… from there: so the bundle just built can be shown
 * like any other, its page in a frame, exactly the files of its download.
 */
const LIVE = 'faustwasm-webclap-live';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (!new URL(event.request.url).pathname.includes('/live/')) return;
  event.respondWith(
    caches
      .open(LIVE)
      .then((cache) => cache.match(event.request, { ignoreSearch: true }))
      .then((found) => found ?? new Response('not built yet', { status: 404 })),
  );
});
