import type { Shows, Space } from "@twodb/app-kit";
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { Nora, NoraState } from "../lib/nora.ts";

interface Membrain {
  nora: Nora;
  show: Shows;
  zone: string;
  /** All of the workspace. */
  spaces: Space[];
  /** Above the settings and in the menu of Nora: choosing the workspace and the spaces. */
  above?: ReactNode;
  links: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
}
const Context = createContext<Membrain | null>(null);
export const useMembrain = () => useContext(Context)!;
export const MembrainProvider = ({ value, children }: { value: Membrain; children: ReactNode }) => <Context value={value}>{children}</Context>;
export const useShows = () => useMembrain().show;

/** Only draws again when this part of it is another one. */
export function useNora<T>(part: (s: NoraState) => T): T {
  const { nora } = useMembrain();
  return useSyncExternalStore(nora.watch, () => part(nora.now()));
}
