import { useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from "@twodb/blocks";
import type { Account, EngageClient } from "../lib/engage-client";
import { GoogleOAuthSettings } from "./GoogleOAuthSettings";

export function EngageSettings({
  client,
  spaceId,
  accounts,
  busy,
  onChanged,
}: {
  client: EngageClient;
  spaceId: string;
  accounts: Account[];
  busy: boolean;
  onChanged: () => void;
}) {
  const [provider, setProvider] = useState<"twodb" | "gmail">("twodb");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState(993);
  const [oauth, setOauth] = useState<{ state: string } | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const run = async (operation: () => Promise<void>) => {
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (provider === "twodb") {
        await client.createTwodb({ spaceId, name, address, connection: { username, password, imapHost, imapPort } });
        setPassword("");
        setNotice("IMAP account connected. No SMTP connection was made.");
        onChanged();
      } else {
        const result = await client.startGoogle(spaceId, name);
        setOauth({ state: result.state });
        window.open(result.url, "_blank", "noopener,noreferrer");
        setNotice("Complete Google sign-in, then paste the full callback URL below.");
      }
    });
  };
  return (
    <div className="grid max-w-3xl gap-6">
      <GoogleOAuthSettings client={client} />
      <Card>
        <CardHeader>
          <CardTitle>Connect account</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex gap-2">
            <Button variant={provider === "twodb" ? "primary" : "secondary"} onClick={() => setProvider("twodb")}>
              TwoDB / IMAP
            </Button>
            <Button variant={provider === "gmail" ? "primary" : "secondary"} onClick={() => setProvider("gmail")}>
              Gmail
            </Button>
          </div>
          <form className="grid gap-4" onSubmit={submit}>
            <Field label="Account name">
              <Input required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            {provider === "twodb" ? (
              <>
                <Field label="Email address">
                  <Input type="email" required value={address} onChange={(event) => setAddress(event.target.value)} />
                </Field>
                <Field label="IMAP username">
                  <Input required value={username} onChange={(event) => setUsername(event.target.value)} />
                </Field>
                <Field label="IMAP password">
                  <Input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} />
                </Field>
                <Field label="IMAP host">
                  <Input required value={imapHost} onChange={(event) => setImapHost(event.target.value)} />
                </Field>
                <Field label="IMAP port">
                  <Input type="number" min={1} max={65535} value={imapPort} onChange={(event) => setImapPort(Number(event.target.value))} />
                </Field>
              </>
            ) : (
              <p className="text-sm text-ink-muted">
                Google sign-in requests Gmail, Calendar, and Contacts access for current and future features. Engage currently makes no provider changes, and
                your Google password is never shared with TwoDB.
              </p>
            )}
            <Button type="submit" disabled={busy || !spaceId}>
              {provider === "twodb" ? "Verify and connect" : "Sign in with Google"}
            </Button>
          </form>
          {oauth ? (
            <div className="mt-4 grid gap-3">
              <Field label="Google callback URL">
                <Input value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} placeholder="https://…?code=…&state=…" />
              </Field>
              <Button
                disabled={busy || !callbackUrl}
                onClick={() =>
                  void run(async () => {
                    await client.completeGoogle(oauth.state, callbackUrl);
                    setOauth(null);
                    setCallbackUrl("");
                    setNotice("Gmail account connected.");
                    onChanged();
                  })
                }
              >
                Complete Google connection
              </Button>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-4 text-destructive">
              {error}
            </p>
          ) : null}
          {notice ? <p className="mt-4 text-ink-muted">{notice}</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Accounts in this Space</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-outline">
            {accounts.map((account) => (
              <li key={account.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <strong className="block">{account.name}</strong>
                  <small className="text-ink-muted">
                    {account.provider} · {account.address} · {account.status}
                  </small>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Disconnect ${account.name}? Local cached mail, events, folders, and contacts will be deleted. The provider is not changed.`,
                      )
                    )
                      void run(async () => {
                        await client.disconnect(account.id);
                        onChanged();
                      });
                  }}
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
          {!accounts.length ? <p className="text-ink-muted">No accounts connected.</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}
