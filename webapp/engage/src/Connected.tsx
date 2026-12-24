import { Alert, Button, CenteredPage, Stack, Text } from "@twodb/blocks";
import { codeOf, messageOf } from "@twodb/app-kit/lib";
import type { AccountRow } from "@twodb/engage-ui";
import { rpc } from "@twodb/session";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

/** Only once, although React may draw the page twice. */
let finishing: Promise<AccountRow> | undefined;

/**
 * Where Google sends the browser back. The state says which sign-in it belongs to, and only the user who
 * began it can finish it. The address does not say in which workspace that was, so they are tried in turn.
 */
export function Connected({ workspaces }: { workspaces: string[] }) {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const [state, code] = [q.get("state"), q.get("code")];
    // The code must not stay in the history.
    history.replaceState(null, "", "/engage/connected");
    if (!finishing) {
      if (!state || !code) return setProblem(q.get("error") === "access_denied" ? "You did not allow the access at Google." : "This address does not belong to a sign-in.");
      finishing = finish(workspaces, state, code);
    }
    let gone = false;
    finishing.then(
      () => gone || void navigate("/settings/accounts", { replace: true }),
      (e) => gone || setProblem(messageOf(e)),
    );
    return () => void (gone = true);
  }, [workspaces, navigate]);
  return (
    <CenteredPage title="Connecting the account">
      {problem ? (
        <Stack gap="md">
          <Alert tone="danger">{problem}</Alert>
          <Button onClick={() => void navigate("/settings/accounts", { replace: true })}>Back to the accounts</Button>
        </Stack>
      ) : (
        <Text variant="muted">One moment…</Text>
      )}
    </CenteredPage>
  );
}

async function finish(workspaces: string[], state: string, code: string): Promise<AccountRow> {
  let last: unknown;
  for (const workspace of workspaces) {
    try {
      return (await rpc("engage.account.finish", { state, code }, { workspace })) as AccountRow;
    } catch (e) {
      last = e;
      if ((codeOf(e) ?? (e as { code?: string }).code) !== "engage.sign_in_expired") throw e;
    }
  }
  throw last;
}
