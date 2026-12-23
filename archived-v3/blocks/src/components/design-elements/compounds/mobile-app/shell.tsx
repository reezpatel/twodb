import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { ArrowLeft, CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { cn } from "../../../../lib/utils";
import { Button } from "../../atoms/button/button";
import { Input } from "../../atoms/input/input";
import { Text } from "../../../ui/text/text";
import { IconButton } from "../../../ui/icon-button/icon-button";
import { PageToolbar } from "../../../ui/page-toolbar/page-toolbar";

export interface MobileAppNavItem {
  id: string;
  label: string;
  icon: ReactNode;
  badge?: ReactNode;
}

export interface MobileAppToast {
  id: string | number;
  message: ReactNode;
  tone?: "info" | "success" | "error";
  action?: { label: string; onSelect: () => void };
}

export interface MobileAppFabProps extends ComponentProps<typeof Button> {
  label: string;
}

/** Primary floating action anchored above the shell's bottom navigation. */
export function MobileAppFab({ label, children, ...props }: MobileAppFabProps) {
  return (
    <Button variant="primary" size="iconLg" className="rounded-full shadow-lg" aria-label={label} title={label} {...props}>
      {children}
    </Button>
  );
}

export interface MobileAppShellProps {
  title: ReactNode;
  subtitle?: ReactNode;
  navItems: MobileAppNavItem[];
  activeNavId: string;
  onNavigate: (id: string) => void;
  onBack?: () => void;
  headerAction?: ReactNode;
  leading?: ReactNode;
  children?: ReactNode;
  loading?: boolean;
  loadingLabel?: string;
  signedOut?: ReactNode;
  toasts?: MobileAppToast[];
  onDismissToast?: (id: MobileAppToast["id"]) => void;
  /** Optional app-level navigation. Inkeep supplies its own plugin sidebar and toolbar. */
  chrome?: "navigation" | "content";
  overlay?: ReactNode;
  className?: string;
}

/** App-neutral mobile viewport: header, scrollable content, touch navigation, overlays and toasts. */
export function MobileAppShell({
  title,
  subtitle,
  navItems,
  activeNavId,
  onNavigate,
  onBack,
  headerAction,
  leading,
  children,
  loading = false,
  loadingLabel = "Loading…",
  signedOut,
  toasts = [],
  onDismissToast,
  chrome = "navigation",
  overlay,
  className,
}: MobileAppShellProps) {
  return (
    <div data-slot="mobile-app-shell" className={cn("relative isolate flex h-full min-h-0 flex-col overflow-hidden bg-paper font-sans text-ink", className)}>
      {loading ? (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-muted">
          <span className="size-4 animate-spin rounded-full border-2 border-outline border-t-ink" />
          {loadingLabel}
        </div>
      ) : signedOut ? (
        <div className="min-h-0 flex-1 overflow-y-auto">{signedOut}</div>
      ) : chrome === "content" ? (
        <>
          {headerAction ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-6 z-40 flex justify-end px-5 [&_button]:pointer-events-auto">{headerAction}</div>
          ) : null}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
        </>
      ) : (
        <>
          <PageToolbar
            title={title}
            subtitle={subtitle}
            leading={
              leading ??
              (onBack ? (
                <IconButton label="Back" size="lg" onClick={onBack}>
                  <ArrowLeft />
                </IconButton>
              ) : undefined)
            }
            actions={undefined}
          />
          {headerAction ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-20 z-40 flex justify-end px-5 [&_button]:pointer-events-auto">{headerAction}</div>
          ) : null}
          <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
          <nav aria-label="Primary" className="z-30 shrink-0 border-t border-outline bg-elevation-2 pb-[env(safe-area-inset-bottom)]">
            <div className="mx-auto flex h-16 max-w-md items-stretch">
              {navItems.map((item) => {
                const selected = item.id === activeNavId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={selected ? "page" : undefined}
                    onClick={() => onNavigate(item.id)}
                    className={cn(
                      "relative flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-base transition-colors",
                      selected ? "text-ink" : "text-ink-muted active:bg-stone active:text-ink",
                    )}
                  >
                    <span className="relative [&_svg]:size-5 [&_svg]:stroke-[1.5]">
                      {item.icon}
                      {item.badge ? <span className="absolute -right-3 -top-2">{item.badge}</span> : null}
                    </span>
                    <span className="font-normal">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </>
      )}
      {overlay}
      {toasts.length ? (
        <div data-slot="mobile-app-toaster" className="pointer-events-none absolute inset-x-0 bottom-20 z-40 flex flex-col items-center gap-2 px-3">
          {toasts.map((toast) => {
            const Icon = toast.tone === "success" ? CircleCheck : toast.tone === "error" ? CircleAlert : Info;
            return (
              <div
                key={toast.id}
                role={toast.tone === "error" ? "alert" : "status"}
                className="pointer-events-auto flex w-full items-center gap-3 rounded-lg border border-outline bg-popover px-3 py-3 text-sm text-popover-foreground shadow-xl"
              >
                <Icon
                  className={cn("size-4 shrink-0", toast.tone === "success" ? "text-success" : toast.tone === "error" ? "text-destructive" : "text-info")}
                />
                <span className="min-w-0 flex-1 break-words">{toast.message}</span>
                {toast.action ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      toast.action!.onSelect();
                      onDismissToast?.(toast.id);
                    }}
                  >
                    {toast.action.label}
                  </Button>
                ) : null}
                <IconButton label="Dismiss" size="sm" onClick={() => onDismissToast?.(toast.id)}>
                  <X />
                </IconButton>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export interface MobileAppSplashProps {
  appName: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  iconVariant?: "badge" | "image";
  loadingLabel?: ReactNode;
}

/** Branded startup screen while the host restores its session and initial data. */
export function MobileAppSplash({ appName, description, icon, iconVariant = "badge", loadingLabel = "Opening your workspace…" }: MobileAppSplashProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-paper px-8 text-center">
      {icon ? (
        <div
          className={
            iconVariant === "image"
              ? "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl [&_img]:size-full [&_img]:object-cover"
              : "flex size-12 shrink-0 items-center justify-center rounded-xl bg-ink text-paper [&_svg]:size-6"
          }
        >
          {icon}
        </div>
      ) : null}
      <div>
        <Text as="h1" variant="base" weight="medium">
          {appName}
        </Text>
        {description ? (
          <Text variant="muted" weight="light" className="mt-1">
            {description}
          </Text>
        ) : null}
      </div>
      <div role="status" className="flex items-center gap-2 text-xs text-ink-muted">
        <span className="size-3.5 animate-spin rounded-full border-2 border-outline border-t-ink" />
        {loadingLabel}
      </div>
    </div>
  );
}

export interface MobileAppLoginProps {
  appName: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  iconVariant?: "badge" | "image";
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  label?: ReactNode;
  placeholder?: string;
  submitLabel?: ReactNode;
  helpText?: ReactNode;
  busy?: boolean;
  error?: ReactNode;
}

/** App-neutral sign-in screen; authentication and validation stay with the host. */
export function MobileAppLogin({
  appName,
  description,
  icon,
  iconVariant = "badge",
  value,
  onValueChange,
  onSubmit,
  label = "Console URL",
  placeholder = "https://console.example.com",
  submitLabel = "Sign in with Console",
  helpText,
  busy = false,
  error,
}: MobileAppLoginProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 overflow-y-auto bg-paper px-8 py-8 text-center">
      {icon ? (
        <div
          className={
            iconVariant === "image"
              ? "flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl [&_img]:size-full [&_img]:object-cover"
              : "flex size-12 shrink-0 items-center justify-center rounded-xl bg-ink text-paper [&_svg]:size-6"
          }
        >
          {icon}
        </div>
      ) : null}
      <div>
        <Text as="h1" variant="base" weight="medium">
          {appName}
        </Text>
        {description ? (
          <Text variant="muted" weight="light" className="mt-1">
            {description}
          </Text>
        ) : null}
      </div>
      <form
        className="flex w-full max-w-sm flex-col items-center gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && value.trim()) onSubmit();
        }}
      >
        <div className="grid w-full gap-1 text-left">
          <Text variant="caption">{label}</Text>
          <Input
            id="mobile-app-login-value"
            aria-label={typeof label === "string" ? label : "Console URL"}
            appearance="filled"
            size="lg"
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            placeholder={placeholder}
            disabled={busy}
            aria-invalid={Boolean(error)}
            autoCapitalize="none"
            autoCorrect="off"
          />
        </div>
        <Button type="submit" width="auto" className="mt-3" loading={busy} disabled={!value.trim()}>
          {submitLabel}
        </Button>
        {error ? (
          <Text variant="danger" role="alert">
            {error}
          </Text>
        ) : null}
        {helpText ? (
          <Text variant="hint" weight="light">
            {helpText}
          </Text>
        ) : null}
      </form>
    </div>
  );
}

export interface MobileAppFrameProps {
  children: ReactNode;
  width?: number;
  height?: number;
  label?: string;
  className?: string;
}

/** Optional device-sized preview container for Storybook and responsive design reviews. */
export function MobileAppFrame({ children, width = 390, height = 844, label = "Mobile app preview", className }: MobileAppFrameProps) {
  return (
    <div
      role="region"
      aria-label={label}
      style={{ width, height, maxWidth: "100%" } satisfies CSSProperties}
      className={cn("relative shrink-0 overflow-hidden rounded-[2rem] border-4 border-ink bg-paper shadow-xl", className)}
    >
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-2 z-[70] h-1 w-16 -translate-x-1/2 rounded-full bg-ink/20" />
      {children}
    </div>
  );
}
