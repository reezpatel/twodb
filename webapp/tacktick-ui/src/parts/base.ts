import { createContext, useContext } from "react";

/**
 * What every address of Tacktick begins with. The standalone website's router already
 * owns `/tacktick`; in the hub this is `/w/<workspace>/tacktick`.
 */
export const BaseContext = createContext("");
export const useBase = () => useContext(BaseContext);

/** Joins a path inside Tacktick to its public address, without double slashes. */
export const atBase = (base: string, path = "") => `${base.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
/** The part below Tacktick, for navigation state and relative routes. */
export const belowBase = (base: string, pathname: string) => pathname.slice(base.replace(/\/$/, "").length) || "/";

