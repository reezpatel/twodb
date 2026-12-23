import { useCallback, useEffect, useMemo, useState } from "react";
import { HubClient, Session, SystemStatus } from "./client";
import { SignIn } from "./SignIn";
import { Dashboard } from "./Dashboard";
import { Authorize } from "./Authorize";

export default function App() {
  const client = useMemo(() => new HubClient(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [booted, setBooted] = useState(false);
  const onSignedIn = useCallback((session: Session) => setSession(session), []);
  const loadSession = async () => {
    try {
      setSession(await client.session());
    } catch {
      setSession(null);
    } finally {
      setBooted(true);
    }
  };
  useEffect(() => {
    void client
      .status()
      .then(setStatus)
      .catch(() => undefined);
    void loadSession();
  }, [client]);
  if (location.pathname === "/authorize") return <Authorize client={client} signedIn={!!session} onSignedIn={onSignedIn} />;
  if (!booted) return <main className="grid min-h-screen place-items-center bg-paper font-sans text-sm text-ink-muted">Starting TwoDB Hub…</main>;
  if (!session) return <SignIn client={client} onSignedIn={loadSession} />;
  return (
    <Dashboard
      client={client}
      session={session}
      status={status}
      onLogout={async () => {
        await client.logout();
        setSession(null);
      }}
    />
  );
}
