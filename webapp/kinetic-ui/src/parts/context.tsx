import { localZone, shows, type Me, type Member, type Shows, type Space } from "@twodb/app-kit";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { CatalogInfo } from "../api/kinetic.ts";

interface Given {
  me: Me;
  /** All of the workspace, and those that are selected. */
  spaces: Space[];
  selected: Space[];
  people: Member[];
  catalog: CatalogInfo;
}
interface Value extends Given {
  nameOf: (user: string) => string;
  shows: Shows;
}
const Context = createContext<Value | null>(null);
export const useKinetic = () => useContext(Context)!;

export function KineticProvider({ me, spaces, selected, people, catalog, children }: Given & { children: ReactNode }) {
  const value = useMemo<Value>(() => ({ me, spaces, selected, people, catalog, shows: shows(localZone()), nameOf: (user) => people.find((p) => p.user === user)?.name ?? "Somebody" }), [me, spaces, selected, people, catalog]);
  return <Context value={value}>{children}</Context>;
}
