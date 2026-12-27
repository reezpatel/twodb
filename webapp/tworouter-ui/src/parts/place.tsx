import type { ContentProps } from "@twodb/app-kit/hub";
import { createContext, useContext } from "react";
import { useSearchParams } from "react-router";

type Place = Pick<ContentProps, "base" | "keysPage">;
const Context = createContext<Place>({ base: "", keysPage: "" });
export const PlaceProvider = Context;
/** Where TwoRouter is, for links. */
export const usePlace = () => useContext(Context);

/** The open dialog is in the address, so that another page can link to it. */
export function useDialog<T extends string>(): [dialog: T | null, open: (dialog: T | null) => void] {
  const [query, setQuery] = useSearchParams();
  return [query.get("dialog") as T | null, (dialog) => setQuery(dialog ? { dialog } : {}, { replace: true })];
}
