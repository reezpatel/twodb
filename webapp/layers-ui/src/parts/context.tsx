import { localZone, shows, type Me, type Member, type Shows, type Space } from "@twodb/app-kit";
import { createContext, useContext, useMemo, type ReactNode } from "react";

interface Value {
  me: Me;
  /** All of the workspace. */
  spaces: Space[];
  nameOf: (user: string) => string;
  /** Somebody new is not there until the members are read again. */
  knows: (user: string) => boolean;
  shows: Shows;
}
const Context = createContext<Value | null>(null);
export const useLayers = () => useContext(Context)!;

export function LayersProvider({ me, spaces, people, children }: { me: Me; spaces: Space[]; people: Member[]; children: ReactNode }) {
  const value = useMemo<Value>(() => ({ me, spaces, shows: shows(localZone()), nameOf: (user) => people.find((p) => p.user === user)?.name ?? "Somebody", knows: (user) => people.some((p) => p.user === user) }), [me, spaces, people]);
  return <Context value={value}>{children}</Context>;
}
