import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button, CenteredPage, Checkbox, Disclosure, Field, Input, Label, Stack, Text } from "../../src";
import { account } from "./mock";
import { useToast } from "../parts/toasts";

/** One step of signing in. `state` chooses it: `passkey` (the first), `invite`, `setup`, `app`, `recovery`, `error`. */
export function SignIn({ state }: { state?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [recovery, setRecovery] = useState("");
  const [code, setCode] = useState("");
  const run = (what: string) => (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      toast(`${what} worked in the mock.`, "info");
    }, 700);
  };

  const providers = (
    <>
      <Button type="button" width="full" size="lg" variant="secondary" disabled={busy} onClick={() => toast("Google would open here.", "info")}>
        Continue with Google
      </Button>
      <Button type="button" width="full" size="lg" variant="secondary" disabled={busy} onClick={() => toast("GitHub would open here.", "info")}>
        Continue with GitHub
      </Button>
    </>
  );
  const create = (
    <Stack as="form" gap="md" onSubmit={run("Creating the account")}>
      {state === "setup" ? (
        <Field label="Setup code" hint="From the log of the server">
          <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" font="mono" required />
        </Field>
      ) : null}
      <Field label="Your name">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} required />
      </Field>
      <Button type="submit" size="lg" width="full" disabled={busy} variant={state === "setup" || state === "invite" ? "primary" : "secondary"}>
        <KeyRound /> Create account with a passkey
      </Button>
    </Stack>
  );
  const use = (
    <Button type="button" size="lg" width="full" disabled={busy} variant={state === "invite" ? "secondary" : "primary"} onClick={() => toast("A passkey would be asked for here.", "info")}>
      <KeyRound /> Use a passkey
    </Button>
  );

  if (state === "setup")
    return (
      <CenteredPage title="Set up this server" description="You are the first user, and will be its super admin.">
        <Stack gap="lg">
          {create}
          {providers}
        </Stack>
      </CenteredPage>
    );

  if (state === "app")
    return (
      <CenteredPage title={`Hello, ${account.user.name}`} description={`Which workspaces should “Keeper” have?`}>
        <AppAccess />
      </CenteredPage>
    );

  if (state === "done")
    return (
      <CenteredPage title="Done" description="You can close this page.">
        <Button variant="secondary" width="full">
          Open the app again
        </Button>
      </CenteredPage>
    );

  return (
    <CenteredPage
      title={state === "invite" ? `Join “${account.workspaces[1]!.name}”` : "Sign in to TwoDB"}
      description={state === "invite" ? "Mira Sen invites you." : state === "for-app" ? "For “Keeper”" : undefined}
    >
      <Stack gap="lg">
        {state === "error" ? (
          <Alert tone="danger" action={{ label: "Dismiss", onClick: () => undefined }}>
            The passkey could not be used. Try another way.
          </Alert>
        ) : null}
        {state === "invite" ? create : use}
        {providers}
        {state === "invite" ? <Disclosure label="I have an account">{use}</Disclosure> : <Disclosure label="New here?">{create}</Disclosure>}
        <Disclosure label="Lost your passkey?" defaultOpen={state === "recovery"}>
          <Stack as="form" gap="md" onSubmit={run("The recovery code")}>
            <Field label="Recovery code" hint="Afterwards, add a new passkey in your account.">
              <Input value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" font="mono" required />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>
              Use the recovery code
            </Button>
          </Stack>
        </Disclosure>
      </Stack>
    </CenteredPage>
  );
}

/** Which workspaces an app gets, after it signed somebody in. */
function AppAccess() {
  const toast = useToast();
  const [chosen, setChosen] = useState(() => new Set(account.workspaces.filter((w) => w.is_default || account.workspaces.length === 1).map((w) => w.id)));
  return (
    <Stack gap="lg">
      <Stack gap="md">
        {account.workspaces.map((w) => (
          <Stack key={w.id} direction="row" gap="sm" align="center">
            <Checkbox id={w.id} checked={chosen.has(w.id)} onCheckedChange={(on) => setChosen((old) => new Set(on === true ? [...old, w.id] : [...old].filter((x) => x !== w.id)))} />
            <Label htmlFor={w.id}>{w.name}</Label>
          </Stack>
        ))}
      </Stack>
      <Button size="lg" width="full" disabled={!chosen.size} onClick={() => toast("The app would open now.", "info")}>
        Continue
      </Button>
    </Stack>
  );
}

/** The brand at the top of the card, which the real page gets from the website. */
export function Brand() {
  return (
    <Text variant="heading" as="div" className="mb-2">
      TwoDB
    </Text>
  );
}

