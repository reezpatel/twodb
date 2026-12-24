import { useLargeViewport } from "@twodb/blocks";
import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";

/** Goes to a page of Engage. On wide screens, a mail that is being written stays open beside it. */
export function useGo() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const large = useLargeViewport();
  const write = large ? new URLSearchParams(search).get("write") : null;
  return useCallback(
    (to: string, options?: { replace?: boolean }) => {
      const [path = "", query = ""] = to.split("?");
      const q = new URLSearchParams(query);
      if (write && !q.has("write")) q.set("write", write);
      void navigate(path + (q.size ? `?${q}` : ""), options);
    },
    [navigate, write],
  );
}
