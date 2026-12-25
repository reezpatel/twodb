import { messageOf } from "@twodb/app-kit";
import { Alert, Button, CenteredPage, CopyField, Field, Input, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import { ask } from "./native.ts";

/** `App` hears when it is done. */
export function SignIn({ onBack, onAlone }: { onBack?: () => void; onAlone?: () => void }) {
  const [server, setServer] = useState("app.twodb.io");
  const [step, setStep] = useState<{ browser: true } | { code: string }>();
  const [problem, setProblem] = useState<string>();
  const go = async (work: () => Promise<NonNullable<typeof step>>) => {
    setProblem(undefined);
    try {
      setStep(await work());
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  const browser = () => void go(() => ask("sign_in", { server }).then(() => ({ browser: true })));
  const code = () => void go(() => ask<string>("sign_in_with_code", { server }).then((code) => ({ code })));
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
          ) : (
            <Text>Go on in your browser. It comes back here by itself.</Text>
          )
        ) : (
          <form onSubmit={(e) => (e.preventDefault(), browser())}>
            <Stack>
              <Field label="Server">
                <Input value={server} onChange={(e) => setServer(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
              </Field>
              <Button type="submit" width="full" disabled={!server.trim()}>Continue in the browser</Button>
              <Button type="button" variant="quiet" width="full" disabled={!server.trim()} onClick={code}>Use a code instead</Button>
            </Stack>
          </form>
        )}
        {step ? <Button variant="quiet" onClick={() => setStep(undefined)}>Back</Button> : null}
        {!step && onBack ? <Button variant="quiet" onClick={onBack}>Cancel</Button> : null}
        {!step && onAlone ? <Button variant="quiet" onClick={onAlone}>Only use this machine</Button> : null}
      </Stack>
    </CenteredPage>
  );
}
