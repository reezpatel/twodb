/** After signing out, this browser shows no notifications of any website of the server any more. The server notices when it sends the next one. */
export async function endNotifications() {
  try {
    const all = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(all.map(async (r) => (await r.pushManager?.getSubscription())?.unsubscribe()));
  } catch {
    // Signing out has worked anyway.
  }
}
