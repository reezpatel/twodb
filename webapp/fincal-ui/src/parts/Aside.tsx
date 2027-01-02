import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The place beside the page, where a push drawer moves the page over. */
export const AsideContext = createContext<HTMLElement | null>(null);
export function Aside({ children }: { children: ReactNode }) {
  const aside = useContext(AsideContext);
  return aside ? createPortal(children, aside) : null;
}
