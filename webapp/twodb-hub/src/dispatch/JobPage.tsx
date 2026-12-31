import { Alert, Button, Field, Input, Page, PageHeader, Stack, TerminalView, Text, type TerminalControl } from "@twodb/blocks";
import { Square } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useParams } from "react-router";
import { call, codeOf, messageOf, stream } from "../api/client.ts";
import type { JobInfo } from "../api/dispatch.ts";
import { time, useHere, useQuickAction, useRead } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { isOver, JobDot, words } from "./show.tsx";

export function JobPage() {
  const { me } = useHere();
  const { job = "" } = useParams();
  const first = useRead("dispatch.job.get", { id: job }, me.workspace);
  return (
    <Page>
      <Loaded of={first}>{(j) => <Job key={job} first={j} />}</Loaded>
    </Page>
  );
}

function Job({ first }: { first: JobInfo }) {
  const { me } = useHere();
  const [job, setJob] = useState(first);
  const [problem, setProblem] = useState<string>();
  const machines = useRead("dispatch.workers.list", {}, me.workspace);
  const members = useRead("kernel.members", {}, me.workspace);
  const stop = useQuickAction(() => call("dispatch.job.stop", { id: job.id }, me.workspace), setJob);
  const send = useQuickAction((text: string) => call("dispatch.job.input", { id: job.id, text, end: false }, me.workspace));
  const [typed, setTyped] = useState("");
  const input = useId();
  const { id } = first;
  const { workspace } = me;
  const screen = useRef<{ terminal?: TerminalControl; waiting: ((c: TerminalControl) => void)[] }>({ waiting: [] }).current;
  const ready = useCallback(
    (c: TerminalControl) => {
      screen.terminal = c;
      for (const f of screen.waiting.splice(0)) f(c);
      return () => {
        screen.terminal = undefined;
      };
    },
    [screen],
  );
  // How the job goes is shown without waiting for the terminal, which has to be loaded first.
  useEffect(() => {
    const show = (f: (c: TerminalControl) => void) => void (screen.terminal ? f(screen.terminal) : screen.waiting.push(f));
    const end = new AbortController();
    let after = 0;
    show((c) => c.reset());
    void (async () => {
      while (!end.signal.aborted) {
        try {
          for await (const p of stream("dispatch.job.watch", { id, after }, workspace, end.signal)) {
            setProblem(undefined);
            if (p.kind === "job") setJob(p.job);
            if (p.kind !== "output") continue;
            const bytes = Uint8Array.from(atob(p.data), (x) => x.charCodeAt(0));
            // The beginning is not kept any more, so this does not follow what is shown.
            const gap = p.at > after && after > 0;
            show((c) => {
              if (gap) c.reset();
              c.write(bytes);
            });
            after = p.at + bytes.length;
          }
          return;
        } catch (e) {
          if (end.signal.aborted) return;
          if (codeOf(e) !== "offline" && !codeOf(e)?.startsWith("server.")) return setProblem(messageOf(e));
          setProblem("The connection was lost. It comes back by itself.");
          await new Promise((ok) => setTimeout(ok, 1_000));
        }
      }
    })();
    return () => end.abort();
  }, [id, workspace, screen]);
  const machine = machines.data?.find((m) => m.id === job.worker)?.name ?? "a machine that was removed";
  const who = members.data?.find((m) => m.user === job.user)?.name ?? "somebody who left";
  return (
    <>
      <PageHeader
        title={job.title}
        description={`On ${machine}, by ${who}${job.plugin ? ` through ${job.plugin}` : ""}, ${time(job.created)}`}
        actions={
          isOver(job) ? undefined : (
            <Button variant="outlineDanger" loading={stop.busy} disabled={job.stopping} onClick={() => stop.run(undefined)}>
              <Square /> Stop
            </Button>
          )
        }
      />
      <Stack gap="md">
        {problem ? <Alert tone="warning">{problem}</Alert> : null}
        <Stack direction="row" gap="sm" align="center">
          <JobDot job={job} />
          <Text>{words(job)}</Text>
        </Stack>
        {job.command.trim() !== job.title ? <Text variant="mono">{job.command}</Text> : null}
        {job.folder ? <Text variant="hint">In {job.folder}</Text> : null}
        {job.env.length ? <Text variant="hint">With {job.env.join(", ")}</Text> : null}
        <TerminalView height="page" label="Output" onReady={ready} />
        {job.state.state === "running" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send.run(typed + "\n");
              setTyped("");
            }}
          >
            <Field label="Input" htmlFor={input} hint="For a command that asks for something">
              <Stack direction="row" gap="sm">
                <Input id={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                <Button type="submit" variant="secondary" disabled={send.busy}>Send</Button>
              </Stack>
            </Field>
          </form>
        ) : null}
      </Stack>
    </>
  );
}
