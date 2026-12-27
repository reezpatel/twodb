import { codeOf, type Kernel } from "../lib/index.ts";
import { webHost } from "./host.ts";

/** Notifications while a website is closed (Web Push). */
export interface Push {
  /** `undefined` if it is not possible here, `refused` if the user has forbidden it to the browser. */
  state(): Promise<PushState | undefined>;
  /** Asks the user. Only right after a click. */
  ask(): Promise<PushState>;
  stop(): Promise<PushState>;
}
export type PushState = "on" | "off" | "refused";

type Methods = Pick<Kernel.Methods, "kernel.push.key" | "kernel.push.add" | "kernel.push.remove">;
const worker = () => ("serviceWorker" in navigator ? navigator.serviceWorker : undefined);

/** `public/sw.js` of the website of this plugin. Pages inside of the hub use it too, although they are not below its address. */
const register = (plugin: string) => worker()!.register(`/${plugin}/sw.js`, { scope: `/${plugin}/`, updateViaCache: "none" });
export function startWorker(plugin: string) {
  if (worker())
    void register(plugin).catch(() => {
      // Such as in a private window. The website works without it.
    });
}
/** The worker says `{ open, workspace }` when somebody clicks on a notification while this page is open. */
export function onOpened(plugin: string, workspace: string, go: (page: string) => void) {
  const heard = ({ data }: MessageEvent<{ open?: unknown; workspace?: string } | null>) => {
    if (typeof data?.open !== "string" || !data.open.startsWith("/")) return;
    if (!data.workspace || data.workspace === workspace) return go(data.open);
    location.assign(`/${plugin}${data.open}?workspace=${encodeURIComponent(data.workspace)}`);
  };
  worker()?.addEventListener("message", heard);
  worker()?.startMessages();
  return () => worker()?.removeEventListener("message", heard);
}

export function webPush(plugin: string, workspace: string): Push {
  const host = webHost<Methods, never>(workspace, [], []);
  let offered: Promise<boolean> | undefined;
  /** Whether the server sends any. It refuses an address that is none, and says before that if it is of no use at all. */
  const isOffered = () =>
    (offered ??= host.call("kernel.push.add", { plugin, address: "", public: "", secret: "" }).then(
      () => true,
      (e) => {
        if (codeOf(e) === "offline") offered = undefined;
        return codeOf(e) === "push.address";
      },
    ));
  /** `ready` would never come for a page of the hub. */
  const manager = async () => {
    const r = await register(plugin);
    const next = r.installing ?? r.waiting;
    if (!r.active && next) await new Promise<void>((ok) => next.addEventListener("statechange", () => (r.active || next.state === "redundant") && ok()));
    return r.pushManager;
  };
  const tell = async (s: PushSubscription) => {
    const { p256dh, auth } = s.toJSON().keys ?? {};
    await host.call("kernel.push.add", { plugin, address: s.endpoint, public: p256dh!, secret: auth! });
  };
  return {
    async state() {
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
      await host.call("kernel.push.remove", { plugin, address: has.endpoint });
      return "off";
    },
  };
}
