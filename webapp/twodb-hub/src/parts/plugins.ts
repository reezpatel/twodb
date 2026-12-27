import { hubStore, type HubPlugin } from "@twodb/app-kit/hub";
import { publish } from "@twodb/publish-ui";
import { decode } from "@twodb/decode-ui/hub";
import { tworouter } from "@twodb/tworouter-ui";

/** Plugins whose screens are inside the hub. Each registers them itself; add new ones here. */
export const inHub: HubPlugin[] = [decode, tworouter, publish];
export const store = hubStore(inHub);
