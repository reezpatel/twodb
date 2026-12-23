import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "../../../lib/utils";
import { BottomNav, type BottomNavItem } from "../../appshell/nav/bottom-nav";
import { IconRail, IconRailItem, IconRailSpacer } from "../../appshell/nav/icon-rail";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import type { EngageLayoutKind } from "../engage-types";
import { EngageLayoutProvider, useEngageLayoutKind, useMeasuredLayout } from "../use-engage-layout";

export interface EngageSection extends BottomNavItem {}

export interface EngageShellProps {
  sections: EngageSection[];
  activeSection: string;
  onSection: (id: string) => void;
  /** Left panel (accounts, folders). Desktop: docked. Tablet: hidden — use `rail`. Phone: not shown. */
  sidebar?: React.ReactNode;
  /** Compact slot under the nav rail on tablet (e.g. avatar-only account switcher). */
  rail?: React.ReactNode;
  /** Header title for the list pane / phone top bar. */
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  /** Row of filters/search below the header. */
  toolbar?: React.ReactNode;
  list: React.ReactNode;
  /** Right pane. Phone: replaces the list when `detailOpen`. */
  detail?: React.ReactNode;
  detailOpen?: boolean;
  onCloseDetail?: () => void;
  detailTitle?: React.ReactNode;
  /** Shown in the detail pane when nothing is selected (tablet/desktop). */
  detailEmpty?: React.ReactNode;
  fab?: React.ReactNode;
  /** `narrow`: fixed-width list beside the detail (mail, contacts). `wide`: list fills, detail is a side panel (calendar). */
  listSize?: "narrow" | "wide";
  banner?: React.ReactNode;
  /** `auto` measures the shell; a fixed kind is used by DeviceFrame stories. */
  layout?: EngageLayoutKind | "auto";
  className?: string;
}

/**
 * Adaptive Engage frame.
 * - phone: top bar + one pane (list → detail) + bottom nav
 * - tablet: icon rail + list | detail
 * - desktop: icon rail + sidebar + list | detail
 */
export function EngageShell({ layout = "auto", ...props }: EngageShellProps) {
  const inherited = useEngageLayoutKind();
  const measured = useMeasuredLayout<HTMLDivElement>(layout === "auto", inherited);
  const kind = layout === "auto" ? measured.kind : layout;
  return (
    <div ref={measured.ref} data-slot="engage-shell" data-layout={kind} className={cn("h-full min-h-0 w-full bg-paper font-sans text-ink", props.className)}>
      <EngageLayoutProvider kind={kind}>
        <ShellBody kind={kind} {...props} />
      </EngageLayoutProvider>
    </div>
  );
}

function ShellBody({ kind, sections, activeSection, onSection, sidebar, rail, title, subtitle, headerActions, toolbar, list, detail, detailOpen, onCloseDetail, detailTitle, detailEmpty, fab, banner, listSize = "narrow" }: EngageShellProps & { kind: EngageLayoutKind }) {
  const header = (
    <header className="flex shrink-0 items-center gap-2 border-b border-outline px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <Text as="h2" variant="title" truncate>{title}</Text>
        {subtitle ? <Text variant="caption" truncate>{subtitle}</Text> : null}
      </div>
      {headerActions}
    </header>
  );

  if (kind === "phone") {
    const showingDetail = Boolean(detail && detailOpen);
    return (
      <div className="relative flex h-full min-h-0 flex-col">
        {showingDetail ? (
          <header className="flex shrink-0 items-center gap-1 border-b border-outline px-2 py-2.5">
            <IconButton label="Back" size="lg" onClick={onCloseDetail}><ArrowLeft /></IconButton>
            <Text variant="heading" truncate grow>{detailTitle}</Text>
          </header>
        ) : (
          header
        )}
        {banner}
        {showingDetail ? null : toolbar}
        <div className="min-h-0 flex-1 overflow-y-auto">{showingDetail ? detail : list}</div>
        {fab && !showingDetail ? <div className="pointer-events-none absolute right-4 bottom-20 z-10 [&>*]:pointer-events-auto">{fab}</div> : null}
        <BottomNav items={sections} activeId={activeSection} onSelect={onSection} />
      </div>
    );
  }

  const railItems = (
    <IconRail>
      {sections.map((s) => (
        <IconRailItem key={s.id} label={s.label} active={s.id === activeSection} badge={s.badge} onClick={() => onSection(s.id)} icon={() => <>{s.icon}</>} />
      ))}
      <IconRailSpacer />
      {kind === "tablet" ? rail : null}
    </IconRail>
  );
  return (
    <div className="flex h-full min-h-0">
      {railItems}
      {kind === "desktop" && sidebar ? <aside className="hidden w-60 shrink-0 flex-col gap-3 overflow-y-auto border-r border-outline bg-paper p-3 sm:flex">{sidebar}</aside> : null}
      <section className={cn("flex min-h-0 shrink-0 flex-col border-r border-outline", listSize === "wide" || !(detail || detailEmpty) ? "min-w-0 flex-1" : kind === "desktop" ? "w-[26rem]" : "w-[20rem]")}>
        {header}
        {banner}
        {toolbar}
        <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>
        {fab ? <div className="flex justify-end p-3">{fab}</div> : null}
      </section>
      {detail || detailEmpty ? (
        <section className={cn("flex min-h-0 flex-col", listSize === "wide" ? (detail && detailOpen !== false ? "w-[22rem] shrink-0" : "hidden") : "min-w-0 flex-1")}>
          {detail && detailOpen !== false ? <div className="min-h-0 flex-1 overflow-y-auto">{detail}</div> : <div className="flex flex-1 items-center justify-center p-6">{detailEmpty}</div>}
        </section>
      ) : null}
    </div>
  );
}
