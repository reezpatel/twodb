// Tells that a session needs the user while Decode is closed. It stores nothing and does not touch what the page loads.
//
// The server sends JSON: { title, body, workspace, worker, session }
const idOf = (v) => typeof v === "string" && /^[\w-]{1,100}$/.test(v);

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
    self.registration.showNotification(text(n.title, "Decode"), {
      body: text(n.body, n.title ? "" : "A session needs you"),
      icon: "/icon.svg",
      // A newer one of the same session takes the place of the old one, with a sound.
      tag: `${n.worker}/${n.session}`,
      renotify: true,
      data: { workspace: n.workspace, worker: n.worker, session: n.session },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data ?? {}));
});
async function open({ workspace, worker, session }) {
  const page = idOf(worker) && idOf(session) ? `/s/${worker}/${session}` : "";
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const found = windows.filter((w) => /^\/w\/[^/]+\/decode(\/|$)/.test(new URL(w.url).pathname)).sort((a, b) => Number(b.focused) - Number(a.focused))[0];
  if (found) {
    // It goes there without loading anew, so nothing that is being written gets lost.
    found.postMessage({ open: page || "/", workspace });
    return found.focus().catch(() => {});
  }
  // Without a workspace, the old address finds one.
  await self.clients.openWindow(idOf(workspace) ? `/w/${workspace}/decode${page}` : `/decode${page}`);
}
