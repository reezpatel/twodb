import * as React from "react";
import { ChevronLeft, CloudOff, Download, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Button, Input, Label, cn } from "@twodb/blocks";

export type ConsoleSignInMode = "signin" | "register";

export interface ConsoleSignInProps {
  busy: boolean;
  error: string;
  email: string;
  online: boolean;
  canInstall: boolean;
  applyingUpdate: boolean;
  updateAvailable: boolean;
  onEmailChange: (email: string) => void;
  onSignIn: () => void;
  onRegister: () => void;
  onInstall: () => void;
  onApplyUpdate: () => void;
}

const ENTER = "animate-in fade-in slide-in-from-bottom-4 duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] fill-mode-both motion-reduce:animate-none";
const stagger = (index: number, step = 60): React.CSSProperties => ({ animationDelay: `${index * step}ms` });

/** Same compact TwoDB brand mark used by the legacy Hub login screen. */
function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M2.3 12h2.4v10.95h6.2V14.6h4.6v8.35h6.2V12h-2.4V1.05h-6.2V9.4H8.5V1.05H2.3Z" />
    </svg>
  );
}

function PasskeyIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden {...props}>
      <path
        fill="currentColor"
        d="M9 2a5 5 0 0 0-5 5 5 5 0 0 0 4 4.9V15H6v2h2v3h2v-3h2v-2h-2v-3.1A5 5 0 0 0 14 7a5 5 0 0 0-5-5Zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm9.5 5a2.5 2.5 0 0 0-2.45 2H14v2h2.05a2.5 2.5 0 1 0 2.45-4Z"
      />
    </svg>
  );
}

const jitter = (index: number) => {
  const value = Math.sin(index + 1) * 10_000;
  return value - Math.floor(value);
};

/** Animated backdrop from the TwoDB Hub login, using the shared Blocks tokens. */
function FloatingPaths({ position }: { position: number }) {
  const reduceMotion = useReducedMotion();
  const paths = Array.from({ length: 36 }, (_, index) => ({
    id: index,
    d: `M-${380 - index * 5 * position} -${189 + index * 6}C-${380 - index * 5 * position} -${189 + index * 6} -${312 - index * 5 * position} ${216 - index * 6} ${
      152 - index * 5 * position
    } ${343 - index * 6}C${616 - index * 5 * position} ${470 - index * 6} ${684 - index * 5 * position} ${875 - index * 6} ${684 - index * 5 * position} ${875 - index * 6}`,
    width: 0.5 + index * 0.03,
  }));

  return (
    <div className="pointer-events-none absolute inset-0">
      <svg className="h-full w-full text-ion-deep" fill="none" viewBox="0 0 696 316">
        {paths.map((path) => (
          <motion.path
            key={path.id}
            d={path.d}
            initial={{ pathLength: 0.3 }}
            animate={reduceMotion ? undefined : { pathLength: 1, pathOffset: [0, 1, 0] }}
            stroke="currentColor"
            className="opacity-60"
            strokeOpacity={0.1 + path.id * 0.03}
            strokeWidth={path.width}
            transition={{ duration: 20 + jitter(path.id) * 10, repeat: Number.POSITIVE_INFINITY, ease: "linear" }}
          />
        ))}
      </svg>
    </div>
  );
}

export function ConsoleSignIn(props: ConsoleSignInProps) {
  const [mode, setMode] = React.useState<ConsoleSignInMode>("signin");
  const disabled = props.busy || !props.online;

  return (
    <section data-slot="login" className="relative min-h-svh overflow-hidden bg-paper font-sans lg:grid lg:grid-cols-2">
      <aside data-slot="login-aside" className="relative hidden h-full flex-col overflow-hidden border-e border-outline bg-stone p-10 lg:flex">
        <div aria-hidden className="absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent, transparent, var(--paper))" }} />
        <div className="absolute inset-0">
          <FloatingPaths position={1} />
          <FloatingPaths position={-1} />
        </div>
        <div className={cn(ENTER, "relative z-10 flex items-center gap-2")}>
          <BrandMark className="size-6 text-ink" />
          <span className="text-base font-semibold tracking-[-0.025em] text-ink">TwoDB</span>
          <span className="rounded-full border border-outline px-2 py-0.5 text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
            Console
          </span>
        </div>
        <figure style={stagger(4)} className={cn(ENTER, "relative z-10 mt-auto flex flex-col gap-3")}>
          <blockquote className="text-2xl leading-[1.25] tracking-tight text-ink md:text-3xl">
            One secure control plane for your apps, plugins, and data — with <span className="italic">your workspace and infrastructure</span> in your own
            hands.
          </blockquote>
          <figcaption className="flex items-center gap-2 text-xs uppercase text-muted-foreground">
            <span>TwoDB Console</span>
            <span aria-hidden className="text-outline">
              |
            </span>
            <span>The everything platform</span>
          </figcaption>
        </figure>
      </aside>

      <main data-slot="login-main" className="relative flex min-h-svh flex-col justify-center px-6 py-10 sm:px-8 lg:min-h-0">
        <div aria-hidden className="pointer-events-none absolute inset-0 z-0 opacity-60">
          <div
            className="absolute end-0 top-0 h-320 w-140 -translate-y-88 rounded-full"
            style={{
              background:
                "radial-gradient(68.54% 68.72% at 55.02% 31.46%, color-mix(in oklch, var(--ink) 6%, transparent) 0, color-mix(in oklch, var(--ink) 2%, transparent) 50%, color-mix(in oklch, var(--ink) 1%, transparent) 80%)",
            }}
          />
          <div
            className="absolute end-0 top-0 h-320 w-60 translate-x-[5%] -translate-y-1/2 rounded-full"
            style={{
              background:
                "radial-gradient(50% 50% at 50% 50%, color-mix(in oklch, var(--ion-deep) 8%, transparent) 0, color-mix(in oklch, var(--ink) 1%, transparent) 80%, transparent 100%)",
            }}
          />
        </div>

        <div data-slot="login-panel" className="relative z-10 mx-auto w-full space-y-6 sm:max-w-sm">
          <div className={cn(ENTER, "flex items-center gap-2 lg:hidden")}>
            <BrandMark className="size-6 text-ink" />
            <span className="text-base font-semibold tracking-[-0.025em] text-ink">TwoDB</span>
            <span className="text-xs font-medium uppercase tracking-widest text-muted-foreground">Console</span>
          </div>

          <div data-slot="login-header" className="flex flex-col gap-2">
            <h1 style={stagger(1)} className={cn(ENTER, "font-medium tracking-tight text-ink text-3xl")}>
              Sign in or join.
            </h1>
            <p style={stagger(2)} className={cn(ENTER, "pt-4 text-md text-muted-foreground")}>
              One tap with a passkey. No password to remember, no form to fill.
            </p>
          </div>

          {!props.online && (
            <p role="status" className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
              Reconnect to sign in. Your passkey and workspace data stay on the server.
            </p>
          )}
          {props.error && (
            <p role="alert" style={stagger(2)} className={cn(ENTER, "rounded-md border border-pin/40 bg-pin/10 px-3 py-2 text-sm text-pin")}>
              {props.error}
            </p>
          )}

          <form
            style={stagger(3)}
            className={cn(ENTER, "space-y-3")}
            onSubmit={(event) => {
              event.preventDefault();
              if (!disabled) props.onRegister();
            }}
          >
            {mode === "register" ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="register-email">Email</Label>
                  <Input
                    id="register-email"
                    type="email"
                    value={props.email}
                    onChange={(event) => props.onEmailChange(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email webauthn"
                    required
                    disabled={disabled}
                  />
                </div>
                <Button type="submit" size="lg" disabled={disabled} className="w-full gap-2">
                  {props.busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <PasskeyIcon className="size-4" />}
                  {props.busy ? "Waiting for authenticator…" : "Create first passkey"}
                </Button>
                <Button type="button" variant="ghost" disabled={props.busy} onClick={() => setMode("signin")} className="w-full">
                  <ChevronLeft className="size-4" aria-hidden />
                  Back to sign in
                </Button>
                <p className="text-xs text-muted-foreground">
                  The first passkey creates the console superadmin. Later registrations require an authenticated session.
                </p>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="lg"
                  disabled={disabled}
                  onClick={props.onSignIn}
                  className="w-full gap-2"
                  aria-label={props.busy ? "Waiting for authenticator" : "Sign in with passkey"}
                >
                  {props.busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <PasskeyIcon className="size-4" />}
                  {props.busy ? "Waiting for authenticator…" : "Sign in with passkey"}
                </Button>
                <Button type="button" variant="ghost" disabled={props.busy} onClick={() => setMode("register")} className="w-full">
                  First time? Register a passkey
                </Button>
              </>
            )}
            <span role="status" className="sr-only">
              {props.busy ? "Waiting for authenticator" : ""}
            </span>
          </form>

          <p style={stagger(4)} className={cn(ENTER, "text-xs text-muted-foreground")}>
            By continuing, a passkey is stored on this device and only this device. Your credentials never become workspace data.
          </p>
          {props.canInstall && (
            <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={props.onInstall} className="w-full gap-2 text-muted-foreground">
              <Download className="size-4" aria-hidden /> Install console
            </Button>
          )}
        </div>
      </main>

      <div className="fixed bottom-0 left-0 right-0 z-20 flex flex-col gap-0">
        {!props.online && (
          <div className="flex items-center justify-center gap-2 border-t border-warning/30 bg-paper px-4 py-2 text-xs text-warning sm:hidden" role="status">
            <CloudOff className="size-4" aria-hidden /> Offline
          </div>
        )}
        {props.updateAvailable && (
          <div className="flex items-center justify-center gap-3 border-t border-outline bg-stone px-4 py-3 text-sm text-ink" role="status">
            <RefreshCw className="size-4" aria-hidden />
            <span>A new console shell is ready.</span>
            <button
              type="button"
              className="font-medium underline underline-offset-4 disabled:opacity-50"
              onClick={props.onApplyUpdate}
              disabled={props.applyingUpdate}
            >
              {props.applyingUpdate ? "Updating…" : "Reload to update"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
