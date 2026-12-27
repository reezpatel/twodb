import type { RunInfo } from "@twodb/agent-chat/api";
import { codeOf, messageOf } from "@twodb/app-kit";
import { Alert, Button, EmptyState, Field, FormDialog, IconButton, Input, OpenRow, OpenRows, Stack, StateDot, TerminalView, Text, Toolbar, Spacer, type TerminalControl } from "@twodb/blocks";
import { ArrowLeft, Play, RotateCw, Square, SquareTerminal, Trash2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import type { Worker } from "../lib/worker.ts";
import { useAgain, useAsk, useDo } from "../parts/context.tsx";
import { ago } from "../parts/show.tsx";
import { Panel, type PanelProps } from "./Panel.tsx";

const words = (r: RunInfo) => (r.state.state === "running" ? "Running" : r.state.state === "lost" ? "Lost when the machine was started again" : r.state.code === 0 ? "Ended" : r.state.code === null ? "Stopped" : `Failed with ${r.state.code}`);
const dot = (r: RunInfo) => (r.state.state === "running" ? "working" : r.state.state === "ended" && r.state.code === 0 ? "seen" : r.state.state === "ended" && r.state.code !== null ? "failed" : "stopped");

/** Terminals and background jobs. They go on when the window is closed. */
export function RunsPanel({ worker, session }: PanelProps) {
  const { folder, id } = session;
  const all = useAsk(worker, "worker.run.list", { session: id }, { every: 5_000 });
  const again = useAgain();
  const doIt = useDo();
  const [open, setOpen] = useState<string>();
  const [job, setJob] = useState<string>();
  const refresh = () => again(worker, "worker.run.list");
  const started = (r: RunInfo) => void refresh().then(() => setOpen(r.id));
  const run = all.data?.find((r) => r.id === open);
  if (run)
    return (
      <Stack fill grow>
        <Toolbar label="Run">
          <IconButton label="All terminals and jobs" onClick={() => setOpen(undefined)}><ArrowLeft /></IconButton>
          <StateDot state={dot(run)} label={words(run)} />
          <Text variant="mono" truncate>{run.title || run.command}</Text>
          <Spacer />
          {run.state.state === "running" ? (
            <IconButton label="Stop" onClick={() => doIt(worker.call("worker.run.stop", { run: run.id }), () => void refresh())}><Square /></IconButton>
          ) : (
            <>
              {run.terminal ? null : <IconButton label="Start again" onClick={() => doIt(worker.call("worker.run.start_job", { session: id, folder: run.folder, command: run.command, title: run.title }), started)}><RotateCw /></IconButton>}
              <IconButton label="Remove" variant="danger" onClick={() => doIt(worker.call("worker.run.remove", { run: run.id }), () => (setOpen(undefined), void refresh()))}><Trash2 /></IconButton>
            </>
          )}
        </Toolbar>
        <Run key={run.id} worker={worker} run={run} />
      </Stack>
    );
  return (
    <Panel title="Terminals and jobs">
      <Stack direction="row" gap="sm">
        <Button size="sm" variant="secondary" onClick={() => doIt(worker.call("worker.run.open_terminal", { session: id, folder, columns: 80, rows: 24 }), started)}>
          <SquareTerminal /> New terminal
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setJob("")}>
          <Play /> Start a job
        </Button>
      </Stack>
      {all.error ? <Alert tone="danger">{messageOf(all.error)}</Alert> : null}
      {all.data?.length ? (
        <OpenRows label="Terminals and jobs">
          {all.data.map((r) => (
            <OpenRow key={r.id} title={r.title || r.command} description={`${r.terminal ? "Terminal" : "Job"} · ${words(r)}`} media={<StateDot state={dot(r)} label={words(r)} />} time={ago(r.started)} onOpen={() => setOpen(r.id)} />
          ))}
        </OpenRows>
      ) : all.data ? (
        <EmptyState size="sm" icon={<SquareTerminal />} title="Nothing runs" description="Terminals and jobs go on when you close this window." />
      ) : null}
      {job !== undefined ? (
        <FormDialog open onOpenChange={() => setJob(undefined)} title="Start a job" description={`In ${folder}`} submitLabel="Start" submitDisabled={!job.trim()} onSubmit={() => (doIt(worker.call("worker.run.start_job", { session: id, folder, command: job.trim(), title: null }), started), setJob(undefined))}>
          <Field label="Command">
            <Input value={job} onChange={(e) => setJob(e.target.value)} autoFocus />
          </Field>
        </FormDialog>
      ) : null}
    </Panel>
  );
}

/** Follows the output, also after a lost connection, and sends what is typed. */
function Run({ worker, run }: { worker: Worker; run: RunInfo }) {
  const [problem, setProblem] = useState<string>();
  const size = useRef<[number, number]>(undefined);
  const typed = useRef<{ text: string; busy: boolean }>({ text: "", busy: false });
  const live = run.state.state === "running";
  const ready = useCallback(
    (c: TerminalControl) => {
      const stop = new AbortController();
      let after = 0;
      void (async () => {
        while (!stop.signal.aborted) {
          try {
            await worker.stream(
              "worker.run.watch",
              { run: run.id, after },
              (p) => {
                if (p.kind === "output") {
                  const bytes = Uint8Array.from(atob(p.data), (x) => x.charCodeAt(0));
                  // The beginning is not kept any more, so this does not follow what is shown.
                  if (p.at > after && after > 0) c.reset();
                  c.write(bytes);
                  after = p.at + bytes.length;
                } else if (p.kind === "size") c.resize(p.columns, p.rows);
              },
              stop.signal,
            );
            return;
          } catch (e) {
            if (stop.signal.aborted) return;
            if (codeOf(e) !== "offline") return setProblem(messageOf(e));
            setProblem("The worker cannot be reached. It connects again by itself.");
            await new Promise((r) => setTimeout(r, 1_000));
            if (worker.now().link === "open") setProblem(undefined);
          }
        }
      })();
      if (run.terminal && live) c.focus();
      return () => stop.abort();
    },
    [worker, run.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /** One after the other, so nothing gets out of order; what is typed meanwhile goes along. */
  const type = async (text: string) => {
    const t = typed.current;
    t.text += text;
    if (t.busy) return;
    t.busy = true;
    try {
      while (t.text) {
        const now = t.text;
        t.text = "";
        await worker.call("worker.run.write", { run: run.id, text: now });
      }
      setProblem(undefined);
    } catch (e) {
      t.text = "";
      setProblem(messageOf(e));
    } finally {
      t.busy = false;
    }
  };
  return (
    <>
      {problem ? <Alert tone="warning" layout="banner">{problem}</Alert> : null}
      <TerminalView
        label={run.title || run.command}
        onReady={ready}
        onInput={live ? (t) => void type(run.terminal ? t : t.replace(/\r/g, "\n")) : undefined}
        onSize={(columns, rows) => {
          if (!run.terminal || !live || (size.current?.[0] === columns && size.current[1] === rows)) return;
          size.current = [columns, rows];
          void worker.call("worker.run.resize", { run: run.id, columns, rows }).catch(() => {});
        }}
      />
    </>
  );
}
