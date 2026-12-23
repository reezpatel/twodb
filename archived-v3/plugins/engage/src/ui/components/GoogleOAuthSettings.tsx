import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from "@twodb/blocks";
import type { EngageClient } from "../lib/engage-client";

/** Superadmin-only operator configuration. The saved secret is write-only and never returned by RPC. */
export function GoogleOAuthSettings({ client }: { client: EngageClient }) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [redirectUrl, setRedirectUrl] = useState("");
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    client
      .getGoogleSettings()
      .then((settings) => {
        if (!active) return;
        setClientId(settings.clientId);
        setRedirectUrl(settings.redirectUrl);
        setHasClientSecret(settings.hasClientSecret);
      })
      .catch(() => {
        if (active) setAvailable(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client]);

  if (!available) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    client
      .updateGoogleSettings({ clientId, clientSecret, redirectUrl })
      .then((settings) => {
        setClientId(settings.clientId);
        setRedirectUrl(settings.redirectUrl);
        setHasClientSecret(true);
        setClientSecret("");
        setNotice("Google OAuth configuration saved in Console's encrypted secret store.");
      })
      .catch((cause) => setError((cause as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Google OAuth · Superadmin</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-ink-muted">Loading Google configuration…</p>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            <p className="text-sm text-ink-muted">
              Used for every Gmail account in this installation. The client secret is write-only and is never returned to the browser.
            </p>
            <Field label="Google Client ID">
              <Input
                required
                autoComplete="off"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder="….apps.googleusercontent.com"
              />
            </Field>
            <Field label={hasClientSecret ? "Google Client Secret · saved; enter a replacement" : "Google Client Secret"}>
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
                placeholder={hasClientSecret ? "Enter a new secret to replace the saved one" : "Google OAuth client secret"}
              />
            </Field>
            <Field label="Authorized redirect URL">
              <Input
                required
                type="url"
                value={redirectUrl}
                onChange={(event) => setRedirectUrl(event.target.value)}
                placeholder="https://twodb.unpatch.io/engage/oauth/callback"
              />
            </Field>
            <Button type="submit" disabled={busy || !clientId || !clientSecret || !redirectUrl}>
              {busy ? "Saving…" : "Save Google configuration"}
            </Button>
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
            {notice ? <p className="text-ink-muted">{notice}</p> : null}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
