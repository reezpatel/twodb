import * as React from "react";
import { Text } from "../../ui/text/text";

export interface AppHeaderTitleProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Small status text (e.g. "loading…"), hidden on narrow screens. */
  status?: React.ReactNode;
  /** Right-aligned actions. */
  actions?: React.ReactNode;
}

/** Title (+ optional mono subtitle) on the left, status and actions on the right; goes inside `AppShellHeader`. */
function AppHeaderTitle({ title, subtitle, status, actions }: AppHeaderTitleProps) {
  return (
    <div data-slot="app-header-title" className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
      <div className="min-w-0 flex-1">
        <Text as="h1" variant="heading" truncate>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="mono" truncate className="text-[11px] text-ink-muted">
            {subtitle}
          </Text>
        ) : null}
      </div>
      {status ? <span className="hidden text-[11px] text-ink-muted sm:inline">{status}</span> : null}
      {actions}
    </div>
  );
}

export { AppHeaderTitle };
