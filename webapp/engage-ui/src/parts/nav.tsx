import { useLargeViewport } from "@twodb/blocks";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";

const Base = createContext("");
export const useBase = () => useContext(Base);
/** In the hub, all Engage links begin with the path supplied by its plugin host. */
export function EngageBase({ base = "", children }: { base?: string; children: ReactNode }) { return <Base value={base.replace(/\/$/, "")}>{children}</Base>; }

/** Goes to a page of Engage. On wide screens, a mail that is being written stays open beside it. */
export function useGo() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const base = useBase();
  const large = useLargeViewport();
  const write = large ? new URLSearchParams(search).get("write") : null;
  return useCallback(
    (to: string, options?: { replace?: boolean }) => {
      const [path = "", query = ""] = to.split("?");
      const q = new URLSearchParams(query);
      if (write && !q.has("write")) q.set("write", write);
      void navigate(base + path + (q.size ? `?${q}` : ""), options);
    },
    [navigate, write, base],
  );
}
