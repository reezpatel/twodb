import { messageOf } from "@twodb/app-kit";
import { Alert, EmptyState, IconButton, OpenRow, OpenRows, Output, Spacer, Stack, Text, Toolbar } from "@twodb/blocks";
import { ArrowLeft, ScanSearch } from "lucide-react";
import { useState } from "react";
import { useAsk } from "../parts/context.tsx";
import { time } from "../parts/show.tsx";
import { Panel, type PanelProps } from "./Panel.tsx";

type Entry = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** The exact requests to the model. */
export function InspectorPanel({ worker, session }: PanelProps) {
  const all = useAsk(worker, "worker.session.inspect", { session: session.id, request: null }, { every: 10_000 });
  const [open, setOpen] = useState<string>();
  if (open) return <One worker={worker} session={session} id={open} onClose={() => setOpen(undefined)} />;
  const rows = (all.data ?? []) as Entry[];
  return (
    <Panel title="Inspector">
      <Text variant="hint">Everything that was sent to the model and what came back, kept for 3 days on the worker. It can contain secrets from files.</Text>
      {all.error ? <Alert tone="danger">{messageOf(all.error)}</Alert> : null}
      {rows.length ? (
        <OpenRows label="Requests">
          {rows.map((r, i) => {
            const id = text(r["id"]) || String(i);
            const more = Object.entries(r).filter(([k, v]) => !["id", "at"].includes(k) && text(v)).map(([k, v]) => `${k.replaceAll("_", " ")} ${text(v)}`);
            return <OpenRow key={id} title={typeof r["at"] === "number" ? time(r["at"]) : `Request ${i + 1}`} description={more.join(" · ")} onOpen={() => setOpen(id)} />;
          })}
        </OpenRows>
      ) : all.data ? (
        <EmptyState size="sm" icon={<ScanSearch />} title="Nothing was sent to the model yet" />
      ) : null}
    </Panel>
  );
}
function One({ worker, session, id, onClose }: PanelProps & { id: string; onClose: () => void }) {
  const r = useAsk(worker, "worker.session.inspect", { session: session.id, request: id });
  return (
    <>
      <Toolbar label="Request">
        <IconButton label="All requests" onClick={onClose}><ArrowLeft /></IconButton>
        <Text variant="mono" truncate>{id}</Text>
        <Spacer />
      </Toolbar>
      <Stack grow scroll="y" padding="md" gap="md">
        {r.error ? <Alert tone="danger">{messageOf(r.error)}</Alert> : null}
        {(r.data as Entry[] | undefined)?.map((e, i) =>
          Object.entries(e).map(([k, v]) => (
            <Stack key={`${i} ${k}`} gap="xs">
              <Text variant="label">{k.replaceAll("_", " ")}</Text>
              <Output label={k}>{typeof v === "string" ? v : JSON.stringify(v, null, 2)}</Output>
            </Stack>
          )),
        )}
      </Stack>
    </>
  );
}
