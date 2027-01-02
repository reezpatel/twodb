import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";

// What the back swipe does follows from the history. So everything that can be closed by it is an entry there.

/** The history entries that were opened from another screen of the app. */
const opened = new Set<string>();
/** Where in the history Home is, if it is below the current entry. */
let homeAt: number | undefined;
const position = (): number => window.history.state?.idx ?? 0;

/** Notes what the two above need. Used once, above all screens. */
export function useHistory(base: string) {
  const { key, pathname, search } = useLocation();
  const type = useNavigationType();
  const navigate = useNavigate();
  const before = useRef(key);
  useEffect(() => {
    if (type === "PUSH" || (type === "REPLACE" && opened.has(before.current))) opened.add(key);
    before.current = key;
    const at = position();
    if (pathname === (base || "/") && !new URLSearchParams(search).has("dialog")) homeAt = at;
    else if (type !== "POP" && homeAt !== undefined && at <= homeAt) homeAt = undefined;
  }, [key, type, pathname, search, base]);
  // A form opened by a link gets its screen below it, so that closing and back work as always.
  useEffect(() => {
    const query = new URLSearchParams(search);
    if (position() !== 0 || !query.has("dialog")) return;
    query.delete("dialog"); query.delete("id");
    void navigate(`${pathname}${query.size ? `?${query}` : ""}`, { replace: true });
    void navigate(`${pathname}${search}`);
  }, []);
}

/**
 * Closes what the address has opened, such as a form or details. It goes back, past the steps taken in it,
 * so that a back swipe afterwards does not open it again.
 */
export function useClose() {
  const { key, state } = useLocation();
  const navigate = useNavigate();
  return (to: string) => void (opened.has(key) ? navigate(-1 - (state?.step ?? 0)) : navigate(to, { replace: true }));
}

/** Something open on a page, such as a drawer, which a back swipe closes. */
export function useOverlay(name: string): [string | null, (value: string | null) => void] {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const close = useClose();
  const url = `${pathname}${search}`;
  const value: string | null = state?.[name] ?? null;
  return [value, (next) => {
    if (next) void navigate(url, { state: { ...state, [name]: next }, replace: !!value });
    else if (value) close(url);
  }];
}

/** The steps of a form: a back swipe goes to the one before. */
export function useSteps() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const at: number = state?.step ?? 0;
  return { at, next: () => void navigate(`${pathname}${search}`, { state: { step: at + 1 } }), previous: () => void navigate(-1) };
}

/**
 * Changing between the main places, as Android does it: back leads from any of them to Home,
 * and from Home out of the app.
 */
export function useTabs(base: string) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (path: string) => {
    const home = base || "/";
    const to = path === "/" ? home : `${base}${path}`;
    if (to === pathname) return;
    if (path !== "/") void navigate(`${to}${search}`, { replace: pathname !== home });
    else if (homeAt !== undefined && homeAt < position()) void navigate(homeAt - position());
    else void navigate(`${to}${search}`, { replace: true });
  };
}
