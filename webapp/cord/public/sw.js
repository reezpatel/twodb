// Shows notifications while Cord is closed. It stores nothing and does not touch what the page loads, so a new version of Cord is
// there with the next reload.
//
// The server sends JSON: { title, body, workspace, chat, thread?, message?, number?, call?, tag?, silent?, ringing?, done? }
// - `tag`: a newer one takes the place of the old one. Without it, that is the call, the thread or the chat.
// - `ringing`: stays until the user does something, and vibrates.
// - `done`: what was read (up to `number`), or the call that is over, goes away.
const ICON = "/cord/icon-192.png";
const BADGE = "/cord/badge.png";
const tagOf = (n) => n.tag ?? (n.call ? `call/${n.call}` : n.thread ? `thread/${n.thread}` : `chat/${n.chat}`);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data.json();
  } catch {
    // Something has to be shown, or the browser takes the permission away.
  }
  event.waitUntil(n.done ? done(n) : show(n));
});

async function show(n) {
  const text = (value, other) => (typeof value === "string" && value ? value : other);
  await self.registration.showNotification(text(n.title, "Cord"), {
    body: text(n.body, n.title ? "" : "There is something new"),
    icon: ICON,
    badge: BADGE,
    tag: tagOf(n),
    // Otherwise the second message of a chat makes no sound.
    renotify: !n.silent,
    silent: !!n.silent,
    requireInteraction: !!n.ringing,
    ...(n.ringing ? { vibrate: [600, 300, 600, 300, 600, 300, 600] } : {}),
    data: { workspace: n.workspace, chat: n.chat, thread: n.thread, message: n.message, number: n.number, call: n.call },
  });
}
async function done(n) {
  for (const shown of await self.registration.getNotifications()) {
    const d = shown.data ?? {};
    const same = n.call ? d.call === n.call : !d.call && d.chat === n.chat && (d.thread ?? null) === (n.thread ?? null) && (n.number == null || d.number == null || d.number <= n.number);
    if (same) shown.close();
  }
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (windows.some((w) => w.visibilityState === "visible")) return;
  // Browsers take the permission away from websites that get a message and show nothing. So it is there for a moment, without a sound.
  const tag = `${tagOf(n)}/over`;
  await self.registration.showNotification(n.call ? "The call is over" : "Cord", { icon: ICON, badge: BADGE, tag, silent: true });
  for (const shown of await self.registration.getNotifications({ tag })) shown.close();
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data ?? {}));
});
async function open({ workspace, chat, thread, message, call }) {
  const page = !chat ? "/" : `/chat/${chat}${thread ? `/thread/${thread}` : ""}${message && !call ? `?at=${message}` : ""}`;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const found = windows.filter((w) => /^\/cord(\/|$)/.test(new URL(w.url).pathname)).sort((a, b) => Number(b.focused) - Number(a.focused))[0];
  if (found) {
    // It goes there without loading anew, so nothing that is being written gets lost.
    found.postMessage({ open: page, workspace });
    return found.focus().catch(() => {});
  }
  const at = page + (workspace ? `${page.includes("?") ? "&" : "?"}workspace=${workspace}` : "");
  await self.clients.openWindow("/cord" + at);
}
