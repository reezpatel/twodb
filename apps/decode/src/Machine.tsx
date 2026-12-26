import { useQuery, useQueryClient } from "@tanstack/react-query";
import { messageOf, type Me } from "@twodb/app-kit";
import { Alert, Button, FormDialog, PageHeader, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import { ask, type Home, type Machine } from "./native.ts";

export const useMachine = (on = true) => useQuery({ enabled: on, queryKey: ["machine"], queryFn: () => ask<Machine>("machine"), refetchInterval: 15_000 });

/** What the user should do about the worker of this machine. */
export function needs(m: Machine | undefined, me: Me | undefined): { text: string; action: string } | undefined {
  if (!m || (m.installed === null && !m.state)) return;
  if (m.installed === "no") return { text: "Agents can also work on this machine.", action: "Set up" };
  if (m.installed === "other") return { text: "There is a new version of the worker.", action: "Update" };
  if (!m.state) return { text: "The worker of this machine does not run.", action: "Look" };
  if (me && !m.state.hub.home) return { text: "The worker of this machine is not signed in.", action: "Sign in" };
}

export function MachinePage({ home, me }: { home?: Home; me?: Me }) {
  const { data: m } = useMachine();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [sure, setSure] = useState<"start" | "stop">();
  if (!m) return null;
  const s = m.state;
  const at = s?.hub.home;
  const run = async (what: string, ...steps: [string, Record<string, unknown>?][]) => {
    setSure(undefined);
    setProblem(undefined);
    setBusy(what);
    try {
      for (const [command, params] of steps) await ask(command, params);
    } catch (e) {
      setProblem(messageOf(e));
    }
    await client.invalidateQueries({ queryKey: ["machine"] });
    setBusy(undefined);
  };
  const signIn: [string, Record<string, unknown>?][] = home && !at ? [["machine_sign_in", { home: home.id }]] : [];
  const start = () => void run(m.installed === "no" ? "Setting it up…" : "Starting it…", ["machine_start"], ...signIn);
  const label = m.installed === "no" ? "Set up" : m.installed === "other" ? "Update" : "Start";
  return (
    <>
      <PageHeader title="This machine" description="The worker is a program of its own: agents, terminals and conversations go on when this app is closed. It starts when you sign in to this machine." />
      <Stack>
        {problem ? <Alert tone="danger" icon>{problem}</Alert> : null}
        {s ? (
          <Text>
            It runs, version {s.info.version}.{" "}
            {at ? `It is signed in to ${at.server} as ${at.user_name}, in ${at.workspace_name}.` : "It is not signed in to TwoDB, so shared settings, memory and TwoRouter are missing."}
          </Text>
        ) : (
          <Text>{m.installed === null ? "This app does not bring a worker, and none runs here." : m.installed === "no" ? "It is not set up yet." : "It does not run."}</Text>
        )}
        {at && me && at.workspace !== me.workspace ? <Alert tone="info">It belongs to another workspace than the one that is open. A worker can be signed in to only one.</Alert> : null}
        {s?.hub.problem ? <Alert tone="warning">{s.hub.problem}</Alert> : null}
        {busy ? (
          <Text variant="muted">{busy}</Text>
        ) : (
          <Stack direction="row" gap="sm" wrap>
            {m.installed !== null && (m.installed !== "this" || !s) ? <Button onClick={() => (s?.working ? setSure("start") : start())}>{label}</Button> : null}
            {s && signIn.length ? <Button onClick={() => void run("Signing it in…", ...signIn)}>Sign in to {home!.workspace}</Button> : null}
            {m.installed !== null && m.installed !== "no" ? <Button variant="outlineDanger" onClick={() => setSure("stop")}>Remove</Button> : null}
          </Stack>
        )}
      </Stack>
      {sure ? (
        <FormDialog
          open
          onOpenChange={() => setSure(undefined)}
          title={sure === "start" ? "Update the worker now?" : "Remove the worker?"}
          submitLabel={sure === "start" ? "Update" : "Remove"}
          onSubmit={sure === "start" ? start : () => void run("Ending it…", ["machine_stop"])}
        >
          <Text>
            {s?.working ? `${s.working === 1 ? "One session is" : `${s.working} sessions are`} working and will be interrupted. ` : ""}
            {sure === "start" ? "Terminals and jobs go on." : "It ends and does not start again. The sessions stay on this machine, and are there again when you set it up once more."}
          </Text>
        </FormDialog>
      ) : null}
    </>
  );
}
