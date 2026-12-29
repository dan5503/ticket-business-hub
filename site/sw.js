// Shows the hub's notifications, even when the hub is closed. It stores nothing and never touches how pages load.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "Business Hub", { body: d.body || "", icon: "assets/icon-192.png", badge: "assets/icon-192.png", tag: d.tag || undefined, renotify: Boolean(d.tag), data: { go: d.go || "today" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close(); const go = String(e.notification.data?.go || "today").replace(/[^a-z0-9/-]/gi, "");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => c.url.includes("app.html"));
    if (open) { open.postMessage({ go }); return open.focus(); }
    return self.clients.openWindow(`app.html?go=${encodeURIComponent(go)}`);
  }));
});
