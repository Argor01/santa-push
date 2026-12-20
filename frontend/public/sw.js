const DEFAULT_TITLE = "Пуши от Санты";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { body: event.data.text() };
  }

  const options = {
    body: data.body || "",
    icon: "/icons/bell.png",
    data: { url: data.url || "/" },
    ...(data.tag ? { tag: data.tag, renotify: true } : {}),
  };

  event.waitUntil(
    self.registration.showNotification(data.title || DEFAULT_TITLE, options)
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const key = event.oldSubscription?.options?.applicationServerKey;
      const newSub =
        event.newSubscription ||
        (key
          ? await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: key,
            })
          : null);

      if (!newSub) return;

      await fetch("/api/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: newSub }),
      });
    })().catch((err) => {
      console.error("pushsubscriptionchange failed:", err);
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";

  event.waitUntil(
    (async () => {
      const targetPath = new URL(targetUrl, self.location.origin).pathname;
      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      const existing = clients.find(
        (client) =>
          new URL(client.url).pathname === targetPath && "focus" in client
      );

      if (existing) {
        return existing.focus();
      }
      return self.clients.openWindow(targetUrl);
    })()
  );
});