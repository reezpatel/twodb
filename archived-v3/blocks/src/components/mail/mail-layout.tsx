import * as React from "react";
import { cn } from "../../lib/utils";
import { Alert } from "../design-elements/atoms/alert/alert";

export interface MailLayoutProps {
  sidebar: React.ReactNode;
  title: React.ReactNode;
  /** Buttons rendered at the right of the page header. */
  actions?: React.ReactNode;
  error?: React.ReactNode;
  notice?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** Page frame: sidebar + header (title/actions) + status banners + content. */
function MailLayout({ sidebar, title, actions, error, notice, children, className }: MailLayoutProps) {
  return (
    <div data-slot="mail-layout" className={cn("flex h-full min-h-0 w-full bg-paper text-ink max-md:flex-col", className)}>
      {sidebar}
      <main className="min-w-0 flex-1 overflow-y-auto p-8 max-md:p-4">
        <header className="mb-5 flex items-center justify-between gap-3">
          <h2 className="font-sans text-[19px] font-semibold">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
        {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
        {notice ? <Alert tone="info" className="mb-4">{notice}</Alert> : null}
        {children}
      </main>
    </div>
  );
}

export { MailLayout };
