self.addEventListener("notificationclick", (event) => {
  const targetUrl = event.notification.data?.myRoadUrl;
  if (!targetUrl) return;

  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existingWindow = windows.find((client) => client.url === targetUrl);
    return existingWindow ? existingWindow.focus() : self.clients.openWindow(targetUrl);
  })());
});

const config = new URL(self.location.href).searchParams.get("config");

if (config) {
  importScripts(
    "https://www.gstatic.com/firebasejs/13.1.0/firebase-app-compat.js",
    "https://www.gstatic.com/firebasejs/13.1.0/firebase-messaging-compat.js"
  );

  firebase.initializeApp(JSON.parse(config));
  firebase.messaging().onBackgroundMessage((payload) => {
    if (payload.notification) return;

    const data = payload.data || {};
    const siteUrl = new URL("/", self.location.origin);
    let targetUrl = siteUrl;
    if (data.url) {
      try {
        const destination = new URL(data.url, siteUrl);
        if (destination.origin === siteUrl.origin) targetUrl = destination;
      } catch {
        // The homepage is the fallback for a malformed link.
      }
    }

    return self.registration.showNotification(data.title || "MyRoad India", {
      body: data.body || "You have a new update.",
      icon: "/favicon.svg",
      data: { myRoadUrl: targetUrl.href },
    });
  });
}
