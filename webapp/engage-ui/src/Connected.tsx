import { Alert, Button, CenteredPage, Stack, Text } from "@twodb/blocks";
import { codeOf, messageOf } from "@twodb/app-kit/lib";
import { rpc } from "@twodb/session";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { finishGoogle, googleReturn, nativeGoogleCallback } from "./connected.ts";
import type { AccountRow } from "./api/engage.ts";

/** Connect the browser session without making the protocol module depend on React. */
function finish(workspaces: string[], state: string, code: string) {
  return finishGoogle(workspaces, state, code, async (method, params, scope) => {
    try { return await rpc(method, params, scope) as AccountRow; }
    catch (e) { throw Object.assign(e instanceof Error ? e : new Error("OAuth failed"), { code: codeOf(e) ?? (e as { code?: string })?.code }); }
  });
}

/** The OAuth redirect URI of both the standalone website and the hub. It needs no Engage host or synced workspace yet. */
export function Connected({ workspaces, base = "/engage" }: { workspaces: string[]; base?: string }) {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string>();
  const once = useRef<Promise<void> | undefined>(undefined);
  useEffect(() => {
    const native = nativeGoogleCallback(location.search);
    const q = new URLSearchParams(location.search);
    const [state, code] = [q.get("state"), q.get("code")];
    // The authorization code must not remain in browser history or be used a second time by React StrictMode.
    history.replaceState(null, "", `${base}/connected`);
    once.current ??= (async () => {
      if (!state || !code) throw new Error(q.get("error") === "access_denied" ? "You did not allow the access at Google." : "This address does not belong to a sign-in.");
      const account = await finish(workspaces, state, code);
      if (native) {
        const back = googleReturn(account.id);
        if (!back) throw new Error("Google connected the account, but its answer cannot be opened in the app. Open Engage and refresh Accounts.");
        location.replace(back);
        return;
      }
      navigate("/settings/accounts", { replace: true });
    })().catch((e) => setProblem(messageOf(e)));
  }, [workspaces, base, navigate]);
  return <CenteredPage title="Connecting the account">{problem ? <Stack gap="md"><Alert tone="danger">{problem}</Alert><Button onClick={() => void navigate("/settings/accounts", { replace: true })}>Back to the accounts</Button></Stack> : <Text variant="muted">One moment…</Text>}</CenteredPage>;
}

