import { useState } from "react";
import { Button, Input } from "@twodb/blocks";
import { Pin as PinIcon } from "lucide-react";
import { signIn, DEFAULT_CONSOLE } from "../lib/auth";
import { useApp } from "../state/AppProvider";

export function SignInPage() {
  const { signIn: save } = useApp();
  const [base, setBase] = useState(DEFAULT_CONSOLE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    const attempt = signIn(base, deviceName());
    try {
      const session = await attempt.promise;
      await save(session);
    } catch (e) {
      // Tauri command rejections are plain strings, not Error instances.
      setError(e instanceof Error ? e.message : typeof e === "string" && e ? e : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-ink text-paper">
        <PinIcon className="size-8" />
      </div>
      <div>
        <h1 className="text-2xl font-semibold text-ink">Inkeep</h1>
        <p className="mt-1 text-sm text-ink-muted">Pin boards and bookmarks from your TwoDB workspace.</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-3">
        <label className="flex flex-col gap-1 text-left text-sm">
          <span className="text-ink-muted">Console URL</span>
          <Input value={base} onChange={(e) => setBase(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
        </label>
        <Button size="lg" onClick={() => void start()} loading={busy}>Sign in with Console</Button>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <p className="text-xs leading-relaxed text-ink-muted">Opens your browser to sign in to the Console, then returns here. The app gets a workspace API key scoped to Inkeep — never your password.</p>
      </div>
    </div>
  );
}

const deviceName = () => (typeof navigator !== "undefined" ? navigator.userAgent.split(")")[0]?.split("(")[1]?.split(";")[1]?.trim() || "Android" : "Android");

