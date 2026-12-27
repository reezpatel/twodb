import { HostError, type SpaceId } from "@twodb/app-kit/lib";
import type { Area, DecodeHost, HubHost, WorkerPlace } from "@twodb/decode-ui";
import { ask, connect, on, type Home } from "./native.ts";

const none = () => Promise.reject(new HostError("unsupported", "Decode has no files here."));

function hubHost(home: string, spaces: SpaceId[]): HubHost {
  return {
    canWorkOffline: true,
    call: (method, params, space) => ask("call", { home, method, params, spaces: space ? [space].flat() : spaces }),
    onChange: (tell) =>
      on("changed", (e) => {
        const areas = e.areas.filter((a): a is Area => a === "shared" || a === "memory");
        if (e.home === home && areas.length) tell(areas);
      }),
    // Files go over the connection to a worker, so nothing of Decode uses these.
    stream: none,
    readFile: none,
    sendFile: none,
    openFile: () => {},
    openPage: (address) => void ask("open_page", { address }).catch(() => {}),
  };
}

/** `home`: a workspace on this device. `own`: the worker of this machine, with its id in the list of the hub if it is there. */
export function appHost(at: Home | undefined, spaces: SpaceId[], own: WorkerPlace | undefined, device: string): DecodeHost {
  const home = at?.id;
  return {
    hub: home ? hubHost(home, spaces) : undefined,
    own: own ? [own] : [],
    reaches: (w) => w.address !== null,
    connect: (worker, stop) => connect(worker === own?.id ? {} : { home, worker }, stop),
    openPage: (address) => void ask("open_page", { address }).catch(() => {}),
    openEditor: (worker, folder) => ask("editor", { ...(worker === own?.id ? {} : { home, worker }), folder }),
    // A click brings the app to the front, where the session is at the top of the list. The system does not say which one it was.
    notify: (title, text) => void ask("notify", { title, text }).catch(() => {}),
    badge: (count) => void ask("badge", { count }).catch(() => {}),
    server: at?.server.replace(/^https?:\/\//, ""),
    device,
  };
}
