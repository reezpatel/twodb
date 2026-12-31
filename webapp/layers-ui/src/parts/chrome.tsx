import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** What the frame around all pages gives them. It stays when the page changes. */
export interface Chrome {
  /** At the right of the header. */
  actions: HTMLElement | null;
  /** Beside the page and its header, from the top to the bottom. */
  aside: HTMLElement | null;
  /** Of the open board, for the way at the top. */
  setName: (name: string) => void;
}
export const ChromeContext = createContext<Chrome>({ actions: null, aside: null, setName: () => {} });

export function HeaderActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(ChromeContext);
  return actions ? createPortal(children, actions) : null;
}
export function Aside({ children }: { children: ReactNode }) {
  const { aside } = useContext(ChromeContext);
  return aside ? createPortal(children, aside) : null;
}
export function useName(name: string) {
  const { setName } = useContext(ChromeContext);
  useEffect(() => setName(name), [name, setName]);
}
