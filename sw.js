self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode === "navigate" && new URL(request.url).origin === self.location.origin) {
    event.respondWith(fetch(request));
  }
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = { title: "Nueva cita", body: "Hay una cita que requiere revisión." };
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "Nueva cita", {
      body: payload.body || "Hay una cita que requiere revisión.",
      icon: "assets/icon-192.png",
      badge: "assets/icon-192.png",
      tag: payload.tag || "new-style-cita",
      data: payload.url ? { url: payload.url } : { url: "admin.html" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "admin.html";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const matching = windows.find((window) => window.url.includes(url));
      if (matching) return matching.focus();
      return clients.openWindow(url);
    }),
  );
});
