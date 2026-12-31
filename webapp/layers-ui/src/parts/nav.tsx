import { createContext, useCallback, useContext } from "react";
import * as router from "react-router";

const Base = createContext("");
/** What all addresses of Layers begin with, such as `/w/<workspace>/layers`. */
export const BaseProvider = Base;
export const useBase = () => useContext(Base);

/** As that of the router, for paths of Layers, which begin with `/`. */
export function useNavigate() {
  const [base, navigate] = [useBase(), router.useNavigate()];
  return useCallback((path: string) => void navigate(path === "/" ? base : base + path), [base, navigate]);
}
