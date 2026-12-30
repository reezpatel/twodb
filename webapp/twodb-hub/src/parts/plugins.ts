import { hubStore, type HubPlugin } from "@twodb/app-kit/hub";
import { publish } from "@twodb/publish-ui";
import { fincal } from "@twodb/fincal-ui/hub";
import { decode } from "@twodb/decode-ui/hub";
import { tworouter } from "@twodb/tworouter-ui";
import { unpack } from "@twodb/unpack-ui/hub";

/** Plugins whose screens are inside the hub. Each registers them itself; add new ones here. */
export const inHub: HubPlugin[] = [decode, tworouter, publish, fincal, unpack];
export const store = hubStore(inHub);
