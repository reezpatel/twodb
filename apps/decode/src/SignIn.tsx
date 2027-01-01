import { messageOf } from "@twodb/app-kit";
import { Alert, Button, CenteredPage, CopyField, Field, Input, Stack, Text } from "@twodb/blocks";
import { useEffect, useState } from "react";
import { ask } from "./native.ts";

interface HubAccount {
  id: string;
  server: string;
  user: string;
  userName: string;
  workspace: string;
  workspaceName: string;
  active: boolean;
}

/** `App` hears when it is done. */
export function SignIn({ onBack, onAlone }: { onBack?: () => void; onAlone?: () => void }) {
  const [server, setServer] = useState("app.twodb.io");
  const [step, setStep] = useState<{ browser: true } | { hub: true } | { code: string }>();
  const [problem, setProblem] = useState<string>();
  const [hubAccounts, setHubAccounts] = useState<HubAccount[]>([]);
  useEffect(() => {
    ask<HubAccount[]>("hub_accounts")
      .then((list) => {
        if (Array.isArray(list)) setHubAccounts(list);
      })
      .catch(() => {});
  }, []);
  const go = async (work: () => Promise<NonNullable<typeof step>>) => {
    setProblem(undefined);
    try {
      setStep(await work());
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  const primaryHub = hubAccounts.find((a) => a.active) ?? hubAccounts[0];
  const browser = () => void go(() => ask("sign_in", { server }).then(() => ({ browser: true })));
  const code = () => void go(() => ask<string>("sign_in_with_code", { server }).then((code) => ({ code })));
  const withHub = (account: HubAccount) =>
    void go(() => ask("sign_in_with_hub", { server: account.server, workspace: account.workspace }).then(() => ({ hub: true })));
  return (
    <CenteredPage title="Sign in to TwoDB" description="Then your sessions on all machines are here, with the settings and memory of your workspace.">
      <Stack>
        {problem ? <Alert tone="danger" icon>{problem}</Alert> : null}
        {step ? (
          "code" in step ? (
            <Stack gap="sm">
              <Text>Open {server} where you are signed in. In your account, choose “Enter a code” beside Devices, and enter this one:</Text>
              <CopyField label="Code" value={step.code} />
            </Stack>
          ) : "hub" in step ? (
            <Text>Approve the sign-in in TwoDB Hub. Decode will sign in automatically as soon as you tap Allow.</Text>
          ) : (
            <Text>Go on in your browser. It comes back here by itself.</Text>
          )
        ) : (
          <Stack>
            {primaryHub ? (
              <Stack gap="sm">
                <Button type="button" width="full" onClick={() => withHub(primaryHub)}>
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
                <Button type="submit" variant={primaryHub ? "quiet" : "primary"} width="full" disabled={!server.trim()}>Continue in the browser</Button>
                <Button type="button" variant="quiet" width="full" disabled={!server.trim()} onClick={code}>Use a code instead</Button>
              </Stack>
            </form>
          </Stack>
        )}
        {step ? <Button variant="quiet" onClick={() => setStep(undefined)}>Back</Button> : null}
        {!step && onBack ? <Button variant="quiet" onClick={onBack}>Cancel</Button> : null}
        {!step && onAlone ? <Button variant="quiet" onClick={onAlone}>Only use this machine</Button> : null}
      </Stack>
    </CenteredPage>
  );
}
