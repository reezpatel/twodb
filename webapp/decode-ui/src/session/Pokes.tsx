import type { PokeWhen } from "@twodb/agent-chat/api";
import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Chip, EmptyState, Field, FormDialog, IconButton, Input, Row, Rows, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Bell, Pause, Play, Plus, Trash2, Zap } from "lucide-react";
import { useState } from "react";
import { useAgain, useAsk, useDo } from "../parts/context.tsx";
import { time } from "../parts/show.tsx";
import { Panel, type PanelProps } from "./Panel.tsx";

/** Messages that come to the agent by themselves. */
export function PokesPanel({ worker, session }: PanelProps) {
  const pokes = useAsk(worker, "worker.session.pokes", { session: session.id }, { every: 10_000 });
  const again = useAgain();
  const doIt = useDo();
  const [add, setAdd] = useState(false);
  const change = (id: string, change: "now" | "pause" | "resume" | "delete") => doIt(worker.call("worker.session.change_poke", { session: session.id, id, change }), () => void again(worker, "worker.session.pokes"));
  return (
    <Panel title="Pokes">
      <Text variant="hint">A poke wakes the agent with a message: later, again and again, or when something has happened. Stop pauses all of them.</Text>
      {pokes.error ? <Alert tone="danger">{messageOf(pokes.error)}</Alert> : null}
      {pokes.data?.length ? (
        <Rows>
          {pokes.data.map((p) => (
            <Row
              key={p.id}
              title={p.prompt}
              badges={p.paused ? <Chip readOnly size="sm" tone="warning">Paused</Chip> : null}
              description={`${p.when} · ${p.done} of ${p.times}${p.next && !p.paused ? ` · next ${time(p.next)}` : ""}`}
              actions={
                <>
                  <IconButton label="Give it now" onClick={() => change(p.id, "now")}><Zap /></IconButton>
                  <IconButton label={p.paused ? "Go on" : "Pause"} onClick={() => change(p.id, p.paused ? "resume" : "pause")}>{p.paused ? <Play /> : <Pause />}</IconButton>
                  <IconButton label="Delete" variant="danger" onClick={() => change(p.id, "delete")}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : pokes.data ? (
        <EmptyState size="sm" icon={<Bell />} title="No pokes" />
      ) : null}
      <Stack direction="row">
        <Button size="sm" variant="secondary" onClick={() => setAdd(true)}>
          <Plus /> New poke
        </Button>
      </Stack>
      {add ? <NewPoke worker={worker} session={session} onClose={() => setAdd(false)} /> : null}
    </Panel>
  );
}

const KINDS = { after: "Once, later", cron: "Again and again", command: "When a command succeeds" };
function NewPoke({ worker, session, onClose }: PanelProps & { onClose: () => void }) {
  const again = useAgain();
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<keyof typeof KINDS>("after");
  const [minutes, setMinutes] = useState("30");
  const [cron, setCron] = useState("0 9 * * *");
  const [command, setCommand] = useState("");
  const [times, setTimes] = useState("10");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const min = Number(minutes);
  const many = kind === "after" ? 1 : Number(times);
  const good = prompt.trim() && Number.isInteger(many) && many > 0 && (kind === "cron" ? cron.trim() : min > 0 && (kind === "after" || command.trim()));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const save = async () => {
    const when: PokeWhen = kind === "after" ? { kind, ms: Math.round(min * 60_000) } : kind === "cron" ? { kind, cron: cron.trim(), zone } : { kind, command: command.trim(), every: Math.round(min * 60_000) };
    setBusy(true);
    try {
      await worker.call("worker.session.poke", { session: session.id, prompt: prompt.trim(), when, times: many });
      await again(worker, "worker.session.pokes");
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={onClose} title="New poke" submitLabel="Add" busy={busy} submitDisabled={!good} error={error} onSubmit={() => void save()}>
      <Field label="Message to the agent">
        <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} autoFocus placeholder="Check whether the build is green" />
      </Field>
      <Field label="When">
        <Select value={kind} onValueChange={(k) => setKind(k as keyof typeof KINDS)} options={Object.entries(KINDS).filter(([k]) => k !== "command" || worker.place.commands).map(([value, label]) => ({ value, label }))} />
      </Field>
      {kind === "cron" ? (
        <Field label="Times" hint={`Minute, hour, day, month, weekday, in ${zone}. 0 9 * * 1-5 is every working day at 9.`}>
          <Input value={cron} onChange={(e) => setCron(e.target.value)} />
        </Field>
      ) : (
        <Field label={kind === "after" ? "In so many minutes" : "Look every so many minutes"}>
          <Input inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
      )}
      {kind === "command" ? (
        <Field label="Command" hint="It pokes when this ends without an error.">
          <Input value={command} onChange={(e) => setCommand(e.target.value)} />
        </Field>
      ) : null}
      {kind === "after" ? null : (
        <Field label="At most so often">
          <Input inputMode="numeric" value={times} onChange={(e) => setTimes(e.target.value)} />
        </Field>
      )}
    </FormDialog>
  );
}
