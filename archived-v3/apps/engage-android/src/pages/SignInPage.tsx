import { useState } from "react";
import { Alert, Button, Field, Input } from "@twodb/blocks";
import { DEFAULT_CONSOLE, signIn } from "../lib/auth";
import { useApp } from "../state/AppProvider";
import logo from "../assets/engage.png";

const deviceName = () => (typeof navigator !== "undefined" ? navigator.userAgent.split(")")[0]?.split("(")[1]?.split(";")[1]?.trim() || "Android" : "Android");

export function SignInPage() {
  const { signIn: save } = useApp();
  const [base, setBase] = useState(DEFAULT_CONSOLE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await save(await signIn(base, deviceName()).promise);
    } catch (e) {
      // Tauri command rejections are plain strings, not Error instances.
      setError(e instanceof Error ? e.message : typeof e === "string" && e ? e : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
      <img src={logo} alt="Engage" className="size-20 rounded-2xl" />
      <div>
        <h1 className="text-2xl font-semibold text-ink">Engage</h1>
        <p className="mt-1 text-sm text-ink-muted">Your text messages, mail, calendar and contacts from TwoDB.</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-3 text-left">
        <Field label="Console URL">
          <Input value={base} onChange={(e) => setBase(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
        </Field>
        <Button size="lg" onClick={() => void start()} loading={busy}>
          Sign in with Console
        </Button>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <p className="text-xs leading-relaxed text-ink-muted">Opens your browser to sign in, then returns here. The app gets an API key scoped to Engage, never your password.</p>
      </div>
    </div>
  );
}
