import { localZone, shows, type Me, type Member, type Shows, type Space } from "@twodb/app-kit";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { CatalogInfo } from "../api/kinetic.ts";

interface Value {
  me: Me;
  spaces: Space[];
  people: Member[];
  catalog: CatalogInfo;
  nameOf: (user: string) => string;
  shows: Shows;
}
const Context = createContext<Value | null>(null);
export const useKinetic = () => useContext(Context)!;

export function KineticProvider({ me, spaces, people, catalog, children }: { me: Me; spaces: Space[]; people: Member[]; catalog: CatalogInfo; children: ReactNode }) {
  const value = useMemo<Value>(() => ({ me, spaces, people, catalog, shows: shows(localZone()), nameOf: (user) => people.find((p) => p.user === user)?.name ?? "Somebody" }), [me, spaces, people, catalog]);
  return <Context value={value}>{children}</Context>;
}
