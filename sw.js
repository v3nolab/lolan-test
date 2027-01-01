/* LOLAN service worker: push notifications + offline app shell */
const VERSION = 'lolan-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './icon-maskable-512.png', './badge-72.png', './apple-touch-icon.png', './favicon.ico', './lolan-logo.png'];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's HTTP cache, so old icons are not stored again
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Network first for the page (always get updates), cache fallback when offline.
// Never touch API, websocket, Firebase or third-party requests.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(req).then(res => {
      if (res && res.ok && (req.mode === 'navigate' || SHELL.some(p => url.pathname.endsWith(p.replace('./', '/'))))) {
        const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});

// Push payload is read defensively because the backend format can vary:
// { title, body, url | chatId, tag, icon } at top level or under .notification / .data
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { try { data = { body: event.data.text() }; } catch { data = {}; } }
  const n = data.notification || data;
  const d = data.data || n.data || data;
  const chatId = d.chatId || d.chat_id || (d.message && d.message.chatId);
  // The server sends paths like /#/chats/ID; keep them inside this app's folder.
  const path = d.path && d.path.startsWith('/#/') ? './index.html' + d.path.slice(1).replace('#/rooms/', '#/lolan-cinema/') : '';
  const url = d.url || n.url || path || (chatId ? `./index.html#/chats/${chatId}` : './index.html#/chats');
  const title = n.title || d.title || d.senderName || 'LOLAN';
  const options = {
    body: n.body || d.body || d.text || 'You have a new message',
    icon: n.icon || './icon-192.png',
    badge: './badge-72.png',
    tag: n.tag || d.tag || (chatId ? `chat-${chatId}` : 'lolan'),
    renotify: true,
    data: { url },
    requireInteraction: data.kind === 'call',
    vibrate: data.kind === 'call' ? [500, 250, 500, 250, 500] : [80, 40, 80]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || './index.html#/chats', self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) { c.focus(); if ('navigate' in c) { try { c.navigate(target); } catch {} } else c.postMessage({ type: 'open', url: target }); return; }
      }
      return self.clients.openWindow(target);
    })
  );
});
