import { isZone, localZone, type Shows, shows, type Space } from "@twodb/app-kit";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Overview } from "../api/engage.ts";
import type { Host, Methods } from "../host.ts";
import { myAddresses } from "../lib/people.ts";
import { useHost } from "./data.ts";

export interface Engage {
  host: Host;
  me: Methods["kernel.me"]["result"];
  /** The selected ones. */
  spaces: Space[];
  start: Overview;
  /** The time zone everything is shown in. */
  zone: string;
  show: Shows;
  /** All addresses of the user, in small letters. */
  mine: string[];
}
const Context = createContext<Engage | null>(null);

/** Everything the menus know. Only below `EngageProvider`. */
export const useEngage = () => useContext(Context)!;

export function EngageProvider({ me, spaces, start, children }: Pick<Engage, "me" | "spaces" | "start"> & { children: ReactNode }) {
  const host = useHost();
  const value = useMemo<Engage>(() => {
    const wanted = start.preference?.time_zone;
    const zone = wanted && isZone(wanted) ? wanted : localZone();
    return { host, me, spaces, start, zone, show: shows(zone), mine: myAddresses(start.accounts, start.identities) };
  }, [host, me, spaces, start]);
  return <Context value={value}>{children}</Context>;
}
