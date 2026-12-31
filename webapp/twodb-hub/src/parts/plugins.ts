import { hubStore, type HubPlugin } from "@twodb/app-kit/hub";
import { publish } from "@twodb/publish-ui";
import { fincal } from "@twodb/fincal-ui/hub";
import { folio } from "@twodb/folio-ui/hub";
import { decode } from "@twodb/decode-ui/hub";
import { kinetic } from "@twodb/kinetic-ui/hub";
import { layers } from "@twodb/layers-ui/hub";
import { tworouter } from "@twodb/tworouter-ui";
import { engage } from "@twodb/engage-ui/hub";
import { unpack } from "@twodb/unpack-ui/hub";
import { tacktick } from "@twodb/tacktick-ui/hub";

/** Plugins whose screens are inside the hub. Each registers them itself; add new ones here. */
export const inHub: HubPlugin[] = [decode, tworouter, publish, fincal, folio, engage, unpack, tacktick, kinetic, layers];
export const store = hubStore(inHub);
