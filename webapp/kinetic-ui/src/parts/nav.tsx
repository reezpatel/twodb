import { createContext, useCallback, useContext, type ComponentProps } from "react";
import * as router from "react-router";

const Base = createContext("");
/** What all addresses of Kinetic begin with, such as `/w/<workspace>/kinetic`. */
export const BaseProvider = Base;
export const useBase = () => useContext(Base);

/** As those of the router, for paths of Kinetic, which begin with `/`. */
export function useNavigate() {
  const [base, navigate] = [useBase(), router.useNavigate()];
  return useCallback((path: string, options?: { replace?: boolean }) => navigate(base + path, options), [base, navigate]);
}
type Of<P> = Omit<P, "to"> & { to: string };
export const Link = ({ to, ...rest }: Of<ComponentProps<typeof router.Link>>) => <router.Link to={useBase() + to} {...rest} />;
export const Navigate = ({ to, ...rest }: Of<ComponentProps<typeof router.Navigate>>) => <router.Navigate to={useBase() + to} {...rest} />;
