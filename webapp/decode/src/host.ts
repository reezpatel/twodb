import { HostError, type SpaceId } from "@twodb/app-kit/lib";
import { webHost } from "@twodb/app-kit/web";
import type { Area, DecodeHost, HubMethods, Line } from "@twodb/decode-ui";

const AREAS: Area[] = ["shared", "memory"];

/** Everything goes through the server, also to the workers, as a browser cannot check their certificates. */
export function decodeHost(workspace: string, spaces: SpaceId[]): DecodeHost {
  const hub = webHost<HubMethods, Area>(workspace, spaces, AREAS);
  return {
    hub,
    own: [],
    reaches: (w) => w.address !== null,
    connect: (worker, stop) => connect(`/api/decode/ws?${new URLSearchParams({ workspace, worker })}`, stop),
    openPage: (address) => void window.open(address, "_blank", "noopener,noreferrer"),
    badge: (n) => void (document.title = `${n ? `(${n}) ` : ""}Decode`),
    notify(title, body, open) {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      const n = new Notification(title, { body, icon: "/icon.svg", tag: title });
      n.onclick = () => (window.focus(), open(), n.close());
    },
    device: "Browser",
  };
}

/** The server has signed us in at the worker before it opens the connection. */
function connect(address: string, stop: AbortSignal): Promise<Line> {
  return new Promise((done, fail) => {
    const ws = new WebSocket(address);
    let over = false;
    let why = "The worker cannot be reached.";
    let opened = false;
    const gone: (() => void)[] = [];
    const abort = () => ws.close();
    stop.addEventListener("abort", abort, { once: true });
    // It says itself once the worker is there.
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data as string) as { method?: string; params?: { message?: string } };
      if (m.method === "decode.failed") why = m.params?.message ?? why;
      if (m.method !== "decode.connected") return;
      opened = true;
      done({
        send: (t) => ws.readyState === WebSocket.OPEN && ws.send(t),
        close: () => ws.close(),
        onMessage: (tell) => void (ws.onmessage = ({ data }) => tell(data as string)),
        onClose: (tell) => void (over ? tell() : gone.push(tell)),
      });
    };
    ws.onclose = () => {
      over = true;
      stop.removeEventListener("abort", abort);
      if (!opened) fail(new HostError("offline", why));
      for (const g of gone) g();
    };
  });
}
