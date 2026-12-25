import { codeOf, type Kernel } from "@twodb/app-kit/lib";
import type { Place, Push } from "@twodb/cord-ui";

type State = Awaited<ReturnType<Push["state"]>>;
type Methods = Pick<Kernel.Methods, "kernel.push.key" | "kernel.push.add" | "kernel.push.remove">;
interface Caller {
  call<K extends keyof Methods>(method: K, params: Methods[K]["params"]): Promise<Methods[K]["result"]>;
}
const worker = () => ("serviceWorker" in navigator ? navigator.serviceWorker : undefined);

/** `public/sw.js`: for notifications, and so that Cord can be installed. It stores nothing. */
export function startWorker() {
  void worker()
    ?.register("/cord/sw.js", { scope: "/cord/", updateViaCache: "none" })
    .catch(() => {
      // Such as in a private window. Cord works without it.
    });
}

/** Somebody clicked on a notification while this page was open. */
export function onOpen(workspace: string, go: (page: string) => void) {
  const heard = ({ data }: MessageEvent<{ open?: unknown; workspace?: string }>) => {
    if (typeof data?.open !== "string" || !data.open.startsWith("/")) return;
    if (!data.workspace || data.workspace === workspace) return go(data.open);
    location.assign(`/cord${data.open}${data.open.includes("?") ? "&" : "?"}workspace=${data.workspace}`);
  };
  worker()?.addEventListener("message", heard);
  worker()?.startMessages();
  return () => worker()?.removeEventListener("message", heard);
}

/** What was read here needs no notification any more. */
export async function removeNotices(place: Place, upTo: number) {
  try {
    const r = await worker()?.getRegistration("/cord/");
    for (const n of (await r?.getNotifications?.()) ?? []) {
      const d = n.data as { chat?: string; thread?: string; number?: number; call?: string } | null;
      if (d?.chat === place.chat && (d.thread ?? null) === place.thread && !d.call && (d.number ?? 0) <= upTo) n.close();
    }
  } catch {
    // Notifications are not possible here.
  }
}

/** Notifications while Cord is closed (Web Push). */
export function pushOf(host: Caller): Push {
  let offered: Promise<boolean> | undefined;
  /** Whether the server sends any for Cord. It refuses an address that is none, and says before that if it is of no use at all. */
  const isOffered = () =>
    (offered ??= host.call("kernel.push.add", { plugin: "cord", address: "", public: "", secret: "" }).then(
      () => true,
      (e) => {
        if (codeOf(e) === "offline") offered = undefined;
        return codeOf(e) === "push.address";
      },
    ));
  const manager = async () => (await worker()!.ready).pushManager;
  const tell = async (s: PushSubscription) => {
    const { p256dh, auth } = s.toJSON().keys ?? {};
    await host.call("kernel.push.add", { plugin: "cord", address: s.endpoint, public: p256dh!, secret: auth! });
  };
  return {
    async state(): Promise<State | undefined> {
      if (!worker() || !("PushManager" in window) || !("Notification" in window) || !(await isOffered())) return undefined;
      if (Notification.permission === "denied") return "refused";
      const has = Notification.permission === "granted" && (await (await manager()).getSubscription());
      if (!has) return "off";
      // Again each time: the address may be new, and somebody else may have used this browser.
      await tell(has);
      return "on";
    },
    async ask() {
      // First, as Safari only asks right after a click.
      const answer = await Notification.requestPermission();
      if (answer !== "granted") return answer === "denied" ? "refused" : "off";
      const m = await manager();
      const [key, old] = [await host.call("kernel.push.key", {}), await m.getSubscription()];
      const options = { userVisibleOnly: true, applicationServerKey: key };
      const has = await m.subscribe(options).catch(async (e: unknown) => {
        // The server has another key than before.
        if (!old) throw e;
        await old.unsubscribe();
        return m.subscribe(options);
      });
      await tell(has);
      return "on";
    },
    async stop() {
      const has = await (await manager()).getSubscription();
      if (!has) return "off";
      await has.unsubscribe();
      await host.call("kernel.push.remove", { plugin: "cord", address: has.endpoint });
      return "off";
    },
  };
}
