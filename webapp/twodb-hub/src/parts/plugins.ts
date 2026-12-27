import { hubStore, type HubPlugin } from "@twodb/app-kit/hub";
import { tworouter } from "@twodb/tworouter-ui";

/** Plugins whose screens are inside the hub. Each registers them itself; add new ones here. */
export const inHub: HubPlugin[] = [tworouter];
export const store = hubStore(inHub);
