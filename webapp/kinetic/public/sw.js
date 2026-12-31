// Tells about approvals and failed runs while Kinetic is closed. It stores nothing and does not touch what the page loads.
//
// The server sends JSON: { title, body, page, workspace }
const pageOf = (v) => (typeof v === "string" && /^\/(runs|approvals|w)\/[0-9A-Za-z]{26}$/.test(v) ? v : "/");
const idOf = (v) => (typeof v === "string" && /^[\w-]{1,100}$/.test(v) ? v : undefined);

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
  const page = pageOf(n.page);
  event.waitUntil(
    self.registration.showNotification(text(n.title, "Kinetic"), { body: text(n.body, ""), icon: "/icon.svg", tag: page, renotify: true, data: { page, workspace: idOf(n.workspace) } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data ?? {}));
});
async function open({ page = "/", workspace }) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const found = windows.filter((w) => /^\/w\/[^/]+\/kinetic(\/|$)/.test(new URL(w.url).pathname)).sort((a, b) => Number(b.focused) - Number(a.focused))[0];
  if (found) {
    // It goes there without loading anew, so nothing that is being written gets lost.
    found.postMessage({ open: page, workspace });
    return found.focus().catch(() => {});
  }
  // Without a workspace, the old address finds one.
  await self.clients.openWindow(workspace ? `/w/${workspace}/kinetic${page}` : `/kinetic${page}`);
}
