// Minimaler Service Worker: Er wird nur gebraucht, damit Browser die Seite als App installieren
// lassen. Er speichert nichts zwischen; alle Abrufe gehen unverändert ans Navi.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
