import { useState } from "react";
import { MobileAppLogin } from "@twodb/blocks";
import logo from "../assets/inkeep.png";
import { signIn, DEFAULT_CONSOLE } from "../lib/auth";
import { useApp } from "../state/AppProvider";

export function SignInPage() {
  const { signIn: save } = useApp();
  const [base, setBase] = useState(DEFAULT_CONSOLE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (busy) return;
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
    <MobileAppLogin
      appName="Inkeep"
      description="Pin boards and bookmarks from your TwoDB workspace."
      icon={<img src={logo} alt="Inkeep" />}
      iconVariant="image"
      value={base}
      onValueChange={setBase}
      onSubmit={() => void start()}
      label="Console URL"
      placeholder={DEFAULT_CONSOLE}
      submitLabel="Sign in with Console"
      helpText="Opens your browser to sign in to the Console, then returns here. The app gets a workspace API key scoped to Inkeep — never your password."
      busy={busy}
      error={error}
    />
  );
}

const deviceName = () => (typeof navigator !== "undefined" ? navigator.userAgent.split(")")[0]?.split("(")[1]?.split(";")[1]?.trim() || "Android" : "Android");
