self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode === "navigate" && new URL(request.url).origin === self.location.origin) {
    event.respondWith(fetch(request));
  }
});
