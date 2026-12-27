import type { CheckpointInfo } from "@twodb/agent-chat/api";
import { messageOf } from "@twodb/app-kit";
import { Alert, Button, EmptyState, FormDialog, Row, Rows, Stack, Text } from "@twodb/blocks";
import { History, Plus } from "lucide-react";
import { useState } from "react";
import { useAgain, useAsk, useDecode, useDo } from "../parts/context.tsx";
import { time } from "../parts/show.tsx";
import { FileRows } from "./Changes.tsx";
import { Panel, type PanelProps } from "./Panel.tsx";

export function CheckpointsPanel({ worker, session }: PanelProps) {
  const { folder } = session;
  const all = useAsk(worker, "worker.checkpoint.list", { folder }, { every: 15_000 });
  const again = useAgain();
  const doIt = useDo();
  const [back, setBack] = useState<CheckpointInfo>();
  return (
    <Panel title="Checkpoints">
      <Text variant="hint">The files of the folder, saved before each message. Going back changes only the files, not the conversation.</Text>
      {all.error ? <Alert tone="info">{messageOf(all.error)}</Alert> : null}
      {all.data?.length ? (
        <Rows>
          {all.data.map((c) => (
            <Row
              key={c.id}
              title={c.about || "Checkpoint"}
              description={`${time(c.at)}${c.session && c.session !== session.id ? " · another session" : ""}`}
              actions={<Button variant="secondary" size="sm" onClick={() => setBack(c)}>Go back</Button>}
            />
          ))}
        </Rows>
      ) : all.data ? (
        <EmptyState size="sm" icon={<History />} title="No checkpoints yet" />
      ) : null}
      {all.error ? null : (
        <Stack direction="row">
          <Button size="sm" variant="secondary" onClick={() => doIt(worker.call("worker.checkpoint.add", { folder, about: "By hand" }), () => void again(worker, "worker.checkpoint.list"))}>
            <Plus /> Save the files now
          </Button>
        </Stack>
      )}
      {back ? <GoBack worker={worker} session={session} to={back} onClose={() => setBack(undefined)} /> : null}
    </Panel>
  );
}

function GoBack({ worker, session, to, onClose }: PanelProps & { to: CheckpointInfo; onClose: () => void }) {
  const { sessions } = useDecode();
  const { folder } = session;
  const p = useAsk(worker, "worker.checkpoint.preview", { folder, id: to.id });
  const again = useAgain();
  const doIt = useDo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    setBusy(true);
    try {
      await worker.call("worker.checkpoint.restore", { folder, id: to.id });
      doIt(again(worker, "worker.checkpoint.list", "worker.git.changes", "worker.git.file"), "The files are as they were. The state before was saved, too.");
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const others = p.data?.sessions.filter((s) => s !== session.id).map((id) => sessions.find((x) => x.session.id === id)?.session.title || "Another session") ?? [];
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title="Go back to this state?" description={new Date(to.at).toLocaleString()} submitLabel="Go back" submitVariant="danger" busy={busy} submitDisabled={!p.data?.files.length} error={error ?? (p.error && messageOf(p.error))} onSubmit={() => void run()}>
      {others.length ? <Alert tone="warning">Other sessions worked in this folder since then. Their changes are undone, too: {others.join(", ")}</Alert> : null}
      {p.data ? p.data.files.length ? <FileRows files={p.data.files} /> : <Text variant="muted">Nothing has changed since then.</Text> : p.error ? null : <Text variant="muted">Comparing…</Text>}
    </FormDialog>
  );
}
