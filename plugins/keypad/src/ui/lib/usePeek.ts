import { useCallback } from "react";
import { useTwoDraw } from "./two-draw-context.js";
import { useHostSearchParams, type SearchUpdater } from "./host-router.js";

export interface Peek {
  peekId: string | null;
  openPeek: (id: string) => void;
  closePeek: () => void;
  openFull: (id: string) => void;
}

/** Row peek (AFFiNE's centered peek view) lives in the URL: ?peek=<recordId>. */
export function usePeek(): Peek {
  const { router } = useTwoDraw();
  const { peekId, navigate } = router;
  const path = router.path;
  const openPeek = useCallback((id: string) => navigate(path, { search: { peek: id } }), [navigate, path]);
  const closePeek = useCallback(() => navigate(path, { search: { peek: null } }), [navigate, path]);
  // like the legacy `navigate(\`/${id}\`)`: go to the page, dropping the query string (incl. ?peek=)
  const openFull = useCallback((id: string) => navigate(`/${id}`), [navigate]);
  return { peekId, openPeek, closePeek, openFull };
}

/** `useSearchParams` replacement built on the host router (keeps the current path). */
export function useSearchParams(): [URLSearchParams, (update: SearchUpdater) => void] {
  const { host, router } = useTwoDraw();
  return useHostSearchParams(host, router.search);
}
