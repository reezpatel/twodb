import { useSyncExternalStore } from "react";

/** From outside of the screens, such as another app on a phone. It waits for a session. */
export interface Given {
  text: string;
  files: readonly File[];
}
let now: Given | undefined;
const tell = new Set<() => void>();
export function giveToDecode(g: Given | undefined) {
  now = g;
  for (const t of [...tell]) t();
}
const watch = (t: () => void) => {
  tell.add(t);
  return () => void tell.delete(t);
};
export const useGiven = () => useSyncExternalStore(watch, () => now);
export const wordsOf = (g: Given) => [g.text && "a text", g.files.length === 1 ? g.files[0]!.name : g.files.length && `${g.files.length} files`].filter(Boolean).join(" and ");
