import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, NativeSelect } from "@twodb/blocks";
import { ArrowRight, Check, Database, ExternalLink, Globe2, ShieldCheck } from "lucide-react";
import { HubClient, OidcClient, Session, Workbench } from "./client";

const requestFields = ["response_type", "client_id", "redirect_uri", "scope", "state", "code_challenge", "code_challenge_method", "nonce"] as const;

function authorizationRequest() {
  const query = new URLSearchParams(location.search);
  return Object.fromEntries(requestFields.map((key) => [key, query.get(key) ?? ""]));
}

export function Authorize({ client, signedIn, onSignedIn }: { client: HubClient; signedIn: boolean; onSignedIn: (session: Session) => void }) {
  const request = useMemo(authorizationRequest, []);
  const [email, setEmail] = useState("admin@localhost");
  const [password, setPassword] = useState("");
  const [application, setApplication] = useState<OidcClient | null>(null);
  const [workbenches, setWorkbenches] = useState<Workbench[]>([]);
  const [workbenchId, setWorkbenchId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const [list, application] = await Promise.all([client.workbenches(), client.oidcClient(request.client_id)]);
      setWorkbenches(list);
      setApplication(application);
      setWorkbenchId(list[0]?.id ?? "");
      setLoaded(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not load your workbenches");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void client
      .session()
      .then(onSignedIn)
      .then(() => load())
      .catch(() => setLoaded(false));
  }, [client, onSignedIn]);
  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await client.login(email, password));
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Sign-in failed");
      setBusy(false);
    }
  };
  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const csrf =
        document.cookie
          .split(";")
          .map((value) => value.trim())
          .find((value) => value.startsWith("hub_csrf="))
          ?.slice("hub_csrf=".length) ?? "";
      const response = await fetch("/api/oidc/authorize/approve", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", "x-hub-csrf": csrf },
        body: JSON.stringify({ workbenchId, request }),
      });
      const body = (await response.json()) as { redirectUrl?: string; error?: { message?: string } };
      if (!response.ok || !body.redirectUrl) throw new Error(body.error?.message ?? "Authorization was not approved");
      location.assign(body.redirectUrl);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not authorize application");
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center gap-5 p-5">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg border border-outline bg-ion">
          <Globe2 className="size-5 text-ink" />
        </div>
        <div>
          <h1 className="font-sans text-2xl font-semibold text-ink">Authorize application</h1>
          <p className="text-sm text-ink-muted">TwoDB Hub · OpenID Connect</p>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{application?.name ?? request.client_id}</CardTitle>
          <CardDescription>wants to confirm your Hub identity and access one workbench.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Alert tone="info" title="You stay in control">
            The application receives your Hub account ID, unverified email identifier, and the selected workbench grant. It does not receive your workbench API
            keys.
          </Alert>
          {error ? (
            <Alert tone="danger" title="Authorization failed">
              {error}
            </Alert>
          ) : null}
          {!loaded ? (
            <form className="grid gap-4" onSubmit={login}>
              <Field label="Email">
                <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
              </Field>
              <Field label="Bootstrap password">
                <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
              </Field>
              <Button type="submit" loading={busy} width="full">
                Sign in to continue
                <ArrowRight />
              </Button>
            </form>
          ) : (
            <>
              <Badge tone="success">Signed in to TwoDB Hub</Badge>
              <Field label="Workbench" hint="Only this workbench is included in the application's access token.">
                <NativeSelect value={workbenchId} onChange={(event) => setWorkbenchId(event.target.value)} required>
                  {workbenches.map((workbench) => (
                    <option key={workbench.id} value={workbench.id}>
                      {workbench.displayName} · {workbench.role}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {workbenches.length ? (
                <div className="rounded-md border border-outline bg-elevation-1 p-3 text-sm text-ink">
                  <div className="flex items-center gap-2">
                    <Check className="size-4 text-success" />
                    Identity: Hub account ID and unverified email
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <Check className="size-4 text-success" />
                    Data: full access to the selected workbench
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <ShieldCheck className="size-4 text-success" />
                    Refresh access can be revoked in Hub Applications
                  </div>
                </div>
              ) : (
                <Alert tone="warning" title="No workbench available">
                  Return to Hub and create a workbench before authorizing this application.
                </Alert>
              )}
              <Button onClick={approve} loading={busy} disabled={!workbenchId} width="full">
                Allow access
                <ExternalLink />
              </Button>
            </>
          )}
        </CardContent>
      </Card>
      <p className="text-center text-xs text-ink-muted">
        You will return to the application's registered callback. Hub never adds API keys to the callback URL.
      </p>
    </main>
  );
}
