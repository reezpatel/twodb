import { createContext, useContext, type ReactNode } from "react";
import type { Host } from "./lib/host.ts";

/** Each app knows its own methods; here, any will do. */
export type AnyHost = Host<any, any>;
const HostContext = createContext<AnyHost | null>(null);
export const useAnyHost = () => useContext(HostContext)!;

export function HostProvider({ host, children }: { host: AnyHost; children: ReactNode }) {
  return <HostContext value={host}>{children}</HostContext>;
}
