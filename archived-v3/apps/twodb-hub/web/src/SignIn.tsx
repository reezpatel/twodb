import { useState } from "react";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input } from "@twodb/blocks";
import { Database, KeyRound, ShieldCheck } from "lucide-react";
import { HubClient } from "./client";

export function SignIn({ client, onSignedIn }: { client: HubClient; onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState("admin@localhost");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await client.login(email, password);
      await onSignedIn();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-5 p-5">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg border border-outline bg-ion text-ink">
          <Database className="size-5" />
        </div>
        <div>
          <h1 className="font-sans text-2xl font-semibold text-ink">TwoDB Hub</h1>
          <p className="font-sans text-sm text-ink-muted">Your workbenches, data and files.</p>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Sign in to your Hub</CardTitle>
          <CardDescription>Use the administrator account configured for this instance.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={submit}>
            <Field label="Email">
              <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required />
            </Field>
            <Field label="Bootstrap password" hint="Set through HUB_ADMIN_PASSWORD on the server.">
              <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </Field>
            {error ? (
              <Alert tone="danger" title="Unable to sign in">
                {error}
              </Alert>
            ) : null}
            <Button type="submit" loading={busy} width="full">
              Sign in
            </Button>
          </form>
        </CardContent>
      </Card>
      <Alert tone="warning" title="Development bootstrap authentication">
        This initial build uses the configured administrator password. Passkey registration and multi-user administration are planned next; do not expose this
        mode publicly without an authenticated HTTPS gateway.
      </Alert>
      <div className="flex justify-center gap-4 text-xs text-ink-muted">
        <span className="flex items-center gap-1">
          <KeyRound className="size-3" /> Scoped keys
        </span>
        <span className="flex items-center gap-1">
          <ShieldCheck className="size-3" /> Local-first data
        </span>
      </div>
    </main>
  );
}
