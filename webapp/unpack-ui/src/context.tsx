import { createContext, useContext, type ReactNode } from "react";
import type { Me } from "@twodb/app-kit";
import type { Host, InventoryData } from "./types.ts";

interface Context {
  host: Host;
  data: InventoryData;
  me: Me;
}

const UnpackContext = createContext<Context | null>(null);

export function UnpackProvider({ host, data, me, children }: Context & { children: ReactNode }) {
  return <UnpackContext value={{ host, data, me }}>{children}</UnpackContext>;
}

export function useUnpack(): Context {
  const value = useContext(UnpackContext);
  if (!value) throw new Error("UnpackProvider is missing.");
  return value;
}
