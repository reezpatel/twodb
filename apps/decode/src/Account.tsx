import { codeOf, messageOf } from "@twodb/app-kit";
import { Alert, Button, FormDialog, PageHeader, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import { ask, type Home } from "./native.ts";

export function AccountPage({ home, onAdd }: { home?: Home; onAdd: () => void }) {
  const [ask1, setAsk] = useState<"out" | "unsent">();
  const [problem, setProblem] = useState<string>();
  const out = async () => {
    try {
      await ask("sign_out", { home: home!.id, loseUnsent: ask1 === "unsent" });
      setAsk(undefined);
    } catch (e) {
      if (codeOf(e) === "workspace.unsent") return setAsk("unsent");
      setProblem(messageOf(e));
      setAsk(undefined);
    }
  };
  return (
    <>
      <PageHeader title="Account" />
      <Stack>
        {problem ? <Alert tone="danger" icon>{problem}</Alert> : null}
        <Text>{home ? `Signed in to ${home.server} as ${home.user}, in ${home.workspace}.` : "Not signed in. Only the worker of this machine can be used."}</Text>
        <Stack direction="row" gap="sm" wrap>
          <Button variant="outline" onClick={onAdd}>{home ? "Add a workspace" : "Sign in"}</Button>
          {home ? <Button variant="outlineDanger" onClick={() => setAsk("out")}>Sign out of {home.workspace}</Button> : null}
        </Stack>
      </Stack>
      {ask1 ? (
        <FormDialog open onOpenChange={() => setAsk(undefined)} title={`Sign out of ${home?.workspace}?`} submitLabel="Sign out" onSubmit={() => void out()}>
          <Text>{ask1 === "unsent" ? "Some changes were not sent yet and will be lost." : "It leaves this app. Workers stay signed in, and nothing is deleted on the server."}</Text>
        </FormDialog>
      ) : null}
    </>
  );
}
