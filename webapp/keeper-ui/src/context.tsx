import { createContext, useContext, type ReactNode } from "react";
import type { Me } from "@twodb/app-kit";
import type { KeeperData } from "./types.ts";

export interface KeeperContextValue {
  data: KeeperData;
  me: Me;
  currentUser: string;
  /** Explicitly labelled in the shell. Never inferred from missing backend methods. */
  demo: boolean;
}
const Context = createContext<KeeperContextValue | null>(null);
export function KeeperProvider({ children, ...value }: KeeperContextValue & { children: ReactNode }) { return <Context value={value}>{children}</Context>; }
export function useKeeper(): KeeperContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("KeeperProvider is missing.");
  return value;
}
