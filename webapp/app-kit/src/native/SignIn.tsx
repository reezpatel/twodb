import { Alert, Button, CenteredPage, CopyField, Field, Input, Stack, Text } from "@twodb/blocks";
import { useEffect, useState } from "react";
import { messageOf } from "../lib/index.ts";
import { ask } from "./bridge.ts";
import { kept } from "./kept.ts";

interface HubAccount {
  id: string;
  server: string;
  user: string;
  userName: string;
  workspace: string;
  workspaceName: string;
  active: boolean;
}

/** The app hears by itself when it is done. `problem` is how the last try ended. */
export function SignIn({ about, problem: before, onBack }: { about: string; problem?: string; onBack?: () => void }) {
  const [server, setServer] = useState(kept.get("server") || "app.twodb.io");
  const [step, setStep] = useState<"browser" | "hub" | { code: string }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(before);
  const [hubAccounts, setHubAccounts] = useState<HubAccount[]>([]);
  useEffect(() => {
    setProblem(before);
    if (before) setStep(undefined);
  }, [before]);
  useEffect(() => {
    ask<HubAccount[]>("hub_accounts")
      .then((list) => {
        if (Array.isArray(list)) setHubAccounts(list);
      })
      .catch(() => {});
  }, []);
  // A code that nobody sees any more must not sign in later.
  useEffect(() => () => void ask("stop_signing_in").catch(() => {}), []);
  const go = async (work: () => Promise<NonNullable<typeof step>>) => {
    setProblem(undefined);
    setBusy(true);
    try {
      const next = await work();
      kept.set("server", server.trim());
      setStep(next);
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const primaryHub = hubAccounts.find((a) => a.active) ?? hubAccounts[0];
  const browser = () => void go(async () => (await ask("sign_in", { server: server.trim() }), "browser"));
  const code = () => void go(async () => ({ code: await ask<string>("sign_in_with_code", { server: server.trim() }) }));
  const withHub = (account: HubAccount) =>
    void go(async () => {
      kept.set("server", account.server);
      await ask("sign_in_with_hub", { server: account.server, workspace: account.workspace });
      return "hub";
    });
  const back = () => {
    void ask("stop_signing_in").catch(() => {});
    setStep(undefined);
  };
  return (
    <CenteredPage title="Sign in to TwoDB" description={about}>
      <Stack>
        {problem ? <Alert tone="danger" icon>{problem}</Alert> : null}
        {!step ? (
          <Stack>
            {primaryHub ? (
              <Stack gap="sm">
                <Button type="button" width="full" disabled={busy} onClick={() => withHub(primaryHub)}>
                  Sign in with TwoDB Hub
                </Button>
                <Text type="hint" align="center">
                  {primaryHub.userName || "Signed in"} · {primaryHub.workspaceName || primaryHub.server.replace(/^https?:\/\//, "")}
                </Text>
              </Stack>
            ) : null}
            <form onSubmit={(e) => (e.preventDefault(), browser())}>
              <Stack>
                <Field label="Server">
                  <Input value={server} onChange={(e) => setServer(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                </Field>
                <Button type="submit" variant={primaryHub ? "quiet" : "primary"} width="full" disabled={busy || !server.trim()}>
                  Continue in the browser
                </Button>
                <Button type="button" variant="quiet" width="full" disabled={busy || !server.trim()} onClick={code}>
                  Use a code instead
                </Button>
                {onBack ? (
                  <Button type="button" variant="quiet" width="full" onClick={onBack}>
                    Cancel
                  </Button>
                ) : null}
              </Stack>
            </form>
          </Stack>
        ) : (
          <>
            {step === "browser" ? (
              <Text>Go on in your browser, and choose the workspaces for this device. It comes back here by itself.</Text>
            ) : step === "hub" ? (
              <Text>Approve the sign-in in TwoDB Hub. This app will sign in automatically as soon as you tap Allow.</Text>
            ) : (
              <Stack gap="sm">
                <Text>Open {server} where you are signed in. In your account, choose “Enter a code” beside Devices, and enter this one:</Text>
                <CopyField label="Code" value={step.code} />
              </Stack>
            )}
            <Button variant="quiet" onClick={back}>
              Back
            </Button>
          </>
        )}
      </Stack>
    </CenteredPage>
  );
}
