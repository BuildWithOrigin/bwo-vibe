// Shows the notices the PC sends while the page is closed. Keeps no copy of the page.
self.addEventListener('push', (e) => {
  const { title = 'BWO Vibe', body, tag, screen } = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(title, { body, tag, renotify: !!tag, icon: 'icon.png', data: screen }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const screen = e.notification.data ?? {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ([page]) => {
    if (!page) return self.clients.openWindow(`/#voir=${encodeURIComponent(JSON.stringify(screen))}`);
    page.postMessage(screen);
    return page.focus();
  }));
});
