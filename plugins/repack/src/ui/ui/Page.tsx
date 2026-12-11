import { HeaderCrumbs, RepackPage, RepackSectionCard, RepackSpinner, Stack, type HeaderCrumb } from "@twodb/blocks";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { back } from "../lib/router";

export const Page = RepackPage;
export const Spinner = RepackSpinner;
export const Section = RepackSectionCard;

export const HEADER_SLOT_ID = "tt-header-title";

const CRUMBS: Record<string, string> = { "/items": "Items", "/places": "Places", "/labels": "Labels" };

export interface Crumb {
  label: ReactNode;
  to?: string;
}

/** Page title goes into the top header bar (portal) as a breadcrumb — `Parent / Title` when `onBack` names a parent, just `Title` on root pages. Eyebrow and actions stay in the page. */
export function PageHeader({
  title,
  actions,
  onBack,
  eyebrow,
  trail,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onBack?: boolean | string;
  eyebrow?: ReactNode;
  /** Extra crumbs between the parent link and the title (e.g. a place's ancestors). */
  trail?: Crumb[];
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(HEADER_SLOT_ID)), []);
  const hasBody = eyebrow || actions;
  const parent = typeof onBack === "string" ? onBack : undefined;
  const all: Crumb[] = [...(parent && CRUMBS[parent] ? [{ label: CRUMBS[parent], to: parent }] : []), ...(trail ?? []), { label: title }];
  const items: HeaderCrumb[] = all.map((c) => ({ label: c.label, href: c.to ? "#" + c.to : undefined }));
  return (
    <>
      {slot && createPortal(<HeaderCrumbs items={items} onBack={onBack ? () => back(typeof onBack === "string" ? onBack : "/") : undefined} />, slot)}
      {hasBody && (
        <Stack direction="row" wrap align="center" className="mb-6 gap-x-6 gap-y-3">
          <Stack grow>{eyebrow}</Stack>
          {actions && (
            <Stack direction="row" wrap align="center" gap="sm">
              {actions}
            </Stack>
          )}
        </Stack>
      )}
    </>
  );
}
