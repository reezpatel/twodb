import { useCallback, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { FormDialog, Text, Banner } from "@twodb/blocks";
import { useFolio } from "../parts/context.tsx";
import { sectionPath } from "./routes.ts";
import type { FolioSection } from "./sections.ts";

export interface FolioDestination {
  section: FolioSection;
  /** `/new` creates directly in that section's space. */
  path?: string;
}

/** The place shared by all section links and page creation. */
export function FolioHubNavigation({ children }: { children: (go: (to: FolioDestination) => void) => ReactNode }) {
  const { pages, space } = useFolio();
  const navigate = useNavigate();
  const location = useLocation();
  const [leaving, setLeaving] = useState<FolioDestination>();
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const base = `${location.pathname.split("/folio/")[0]}/folio`;
  const go = useCallback((to: FolioDestination) => {
    const address = sectionPath(base, to.section, to.path);
    if (to.section.space === space.id && !to.path) return void navigate(address);
    const own = ++serial.current;
    setBusy(true);
    void pages.save().then((saved) => {
      if (own !== serial.current) return;
      setBusy(false);
      if (saved) navigate(address);
      else setLeaving(to);
    });
  }, [base, navigate, pages, space.id]);
  const leave = () => {
    const to = leaving;
    setLeaving(undefined);
    if (to) navigate(sectionPath(base, to.section, to.path));
  };
  const stay = () => { serial.current++; setBusy(false); setLeaving(undefined); };
  return <>
    {children(go)}
    <FormDialog open={!!leaving} onOpenChange={(open) => !open && stay()} title="Not saved" submitLabel="Leave without saving" submitVariant="danger" cancelLabel="Stay here" onSubmit={leave}>
      <Text variant="muted">Something that you wrote in “{space.name}” could not be saved. If you leave, it is lost.</Text>
    </FormDialog>
    {busy ? <Banner tone="neutral">Saving before opening the other space…</Banner> : null}
  </>;
}

