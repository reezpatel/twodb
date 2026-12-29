/** URL changes always go through React Router so the hub and Tauri view re-render together. */
import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";

export function useDialogNavigation() {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback((dialog: string, id?: string) => {
    const query = new URLSearchParams(location.search);
    query.set("dialog", dialog);
    if (id) query.set("id", id); else query.delete("id");
    void navigate(`${location.pathname}?${query}`);
  }, [location.pathname, location.search, navigate]);
}
