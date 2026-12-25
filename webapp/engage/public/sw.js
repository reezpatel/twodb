// Shows reminders of events while Engage is closed. It stores nothing and does not touch what the page loads.
//
// The server sends JSON: { title, body, workspace, event, day }
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data.json() ?? {};
  } catch {
    // Something has to be shown, or the browser takes the permission away.
  }
  const text = (value, other) => (typeof value === "string" && value ? value : other);
  event.waitUntil(
    self.registration.showNotification(text(n.title, "Engage"), {
      body: text(n.body, n.title ? "" : "An event begins soon"),
      // A later reminder takes the place of the first one, with a sound.
      tag: `event/${n.event}`,
      renotify: true,
      data: { workspace: n.workspace, day: n.day },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { workspace, day } = event.notification.data ?? {};
  const page = /^\d{4}-\d\d-\d\d$/.test(day) ? `/engage/calendar/day/${day}` : "/engage/calendar";
  // Always a new window: in one that is open, something may just be written.
  event.waitUntil(self.clients.openWindow(page + (workspace ? `?workspace=${encodeURIComponent(workspace)}` : "")));
});
