import { HostError, type SpaceId } from "@twodb/app-kit/lib";
import { onOpened, webHost, webPush } from "@twodb/app-kit/web";
import { ApiError, codeOf, risky, send } from "@twodb/session";
import type { Area, DecodeHost, HubMethods, Line } from "../host.ts";

const AREAS: Area[] = ["shared", "memory"];

/** Everything goes through the server, also to the workers, as a browser cannot check their certificates. */
export function decodeHost(workspace: string, spaces: SpaceId[]): DecodeHost {
  /** The user did not want to confirm, so they are only asked again when they want to connect. */
  let declined = false;
  const hub = webHost<HubMethods, Area>(workspace, spaces, AREAS);
  const push = webPush("decode", workspace);
  /** Then the server tells it, also about workers that this page has no connection to. */
  let pushed = false;
  const known = async <T,>(state: Promise<T>) => {
    const s = await state;
    pushed = s === "on";
    return s;
  };
  return {
    hub,
    own: [],
    reaches: (w) => w.address !== null,
    async connect(worker, stop, asked) {
      const go = () => connect(`/api/decode/ws?${new URLSearchParams({ workspace, worker })}`, stop);
      if (declined && !asked) return go();
      try {
        // A worker can do everything on its machine, so the user has to show once that it is them.
        const line = await risky(go);
        declined = false;
        return line;
      } catch (e) {
        if (codeOf(e) !== "cancelled") throw e;
        declined = true;
        throw new HostError("session.confirm", "Please confirm that it is you.");
      }
    },
    openEditor: (worker, folder) =>
      risky(async () => {
        const { error, address } = (await send("decode/editor", { workspace, worker, folder })).body;
        if (error) throw new ApiError(error.data?.code ?? "internal", error.message);
        return address as string;
      }),
    openPage: (address) => void window.open(address, "_blank", "noopener,noreferrer"),
    title: (page, n) => void (document.title = `${n ? `(${n}) ` : ""}${page} · Decode · TwoDB`),
    server: location.host,
    push: { state: () => known(push.state()), ask: () => known(push.ask()), stop: () => known(push.stop()) },
    onOpen: (go) => onOpened("decode", workspace, go),
    notify(title, body, open) {
      if (pushed || !("Notification" in window) || Notification.permission !== "granted") return;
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
    let problem: { code: string; message: string } | undefined;
    let opened = false;
    const gone: (() => void)[] = [];
    const abort = () => ws.close();
    stop.addEventListener("abort", abort, { once: true });
    // It says itself once the worker is there.
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data as string) as { method?: string; params?: { code: string; message: string } };
      if (m.method === "decode.failed") problem = m.params;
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
      // `risky` knows its own errors.
      if (!opened) fail(problem?.code === "session.confirm" ? new ApiError(problem.code, problem.message) : new HostError(problem?.code ?? "offline", problem?.message ?? "The worker cannot be reached."));
      for (const g of gone) g();
    };
  });
}
