import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CopyField, Field, FormDialog, Row, Rows, Section, Select, Stack, Text } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { codeOf, HostError, localZone, messageOf, shows } from "../lib/index.ts";
import { ask, type Home, type Refused, type Sync } from "./bridge.ts";
import { syncLine } from "./texts.ts";

const nothing = () => {};
/** Who is signed in where, with the ways to add a workspace and to leave one. */
export function AccountDialog({ homes, home, sync, version, onWorkspace, onAdd, onClose, tools }: { homes: Home[]; home: Home; sync?: Sync; version: string; onWorkspace: (id: string) => void; onAdd: () => void; onClose: () => void; tools?: ReactNode }) {
  const [leave, setLeave] = useState<Home>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const now = async () => {
    setBusy(true);
    setProblem(undefined);
    await ask("sync_now", { home: home.id }).catch((e: unknown) => setProblem(messageOf(e)));
    setBusy(false);
  };
  if (leave) return <SignOut home={leave} onClose={() => setLeave(undefined)} />;
  return (
    <FormDialog open onOpenChange={onClose} title="Workspaces and sync" size="lg" submitLabel="" hideSubmit cancelLabel="Close" error={problem} onSubmit={nothing}>
      <Field label="Current workspace">
        <Select aria-label="Current workspace" value={home.id} onValueChange={onWorkspace} options={homes.map((h) => ({ value: h.id, label: h.workspace || h.server }))} searchable={homes.length > 8} />
      </Field>
      <Section
        level={2}
        title="Workspaces on this device"
        actions={
          <Button type="button" size="sm" variant="secondary" onClick={onAdd}>
            Add a workspace
          </Button>
        }
      >
        <Rows>
          {homes.map((h) => (
            <Row
              key={h.id}
              title={h.workspace || h.server}
              description={[h.user, h.server].filter(Boolean).join(", ")}
              actions={
                <Button type="button" size="sm" variant="outlineDanger" aria-label={`Sign out of ${h.workspace || h.server}`} onClick={() => setLeave(h)}>
                  Sign out
                </Button>
              }
            />
          ))}
        </Rows>
      </Section>
      <Section
        level={2}
        title="Sync"
        actions={
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void now()}>
            Sync now
          </Button>
        }
      >
        <Text>{sync ? syncLine(sync, shows(localZone()).full) : "…"}</Text>
      </Section>
      {tools}
      <Text variant="caption">Version {version}</Text>
    </FormDialog>
  );
}

function SignOut({ home, onClose }: { home: Home; onClose: () => void }) {
  const [unsent, setUnsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const out = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      // First everything that can still be sent.
      if (!unsent) await ask("sync_now", { home: home.id }).catch(() => {});
      await ask("sign_out", { home: home.id, loseUnsent: unsent });
      if (import.meta.env.TAURI_ENV_PLATFORM === "android") {
        // A removed home must never remain the implicit destination of another app's share.
        await ask("forget_workspace", { home: home.id });
      }
      onClose();
    } catch (e) {
      if (codeOf(e) === "workspace.unsent") setUnsent(true);
      else setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={onClose} title={`Sign out of ${home.workspace || home.server}?`} submitLabel={unsent ? "Sign out and lose it" : "Sign out"} submitVariant={unsent ? "danger" : "primary"} busy={busy} error={problem} onSubmit={() => void out()}>
      {unsent ? <Alert tone="danger" icon>Some of what you did here was not sent to the server yet. It is lost if you sign out now.</Alert> : <Text>The copy on this device is deleted. Nothing is deleted on the server.</Text>}
    </FormDialog>
  );
}

/** What the server did not accept, so that nothing is lost without a word. */
export function RefusedDialog({ home, describe, onClose }: { home: string; describe?: (r: Refused) => string | undefined; onClose: () => void }) {
  const all = useQuery({ queryKey: ["refused", home], queryFn: () => ask<Refused[]>("refused", { home }), staleTime: 0 });
  const [problem, setProblem] = useState<string>();
  const time = shows(localZone()).full;
  const done = async () => {
    try {
      const last = all.data?.at(-1);
      if (last) await ask("dismiss_refused", { home, id: last.id });
      onClose();
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  const wrong = problem ?? (all.error instanceof HostError ? all.error.message : undefined);
  return (
    <FormDialog open onOpenChange={onClose} title="Not accepted by the server" description="These changes were undone. Copy what you still need." size="lg" submitLabel="Done" cancelLabel="Later" error={wrong} onSubmit={() => void done()}>
      <Stack>
        {all.data?.map((r) => (
          <Stack key={r.id} gap="sm">
            <Text>{describe?.(r) ?? "A change"}, {time(r.time)}</Text>
            <Text variant="danger">{r.message}</Text>
            {r.row ? <CopyField font="mono" label="As it was" value={plain(r.row)} /> : null}
          </Stack>
        ))}
      </Stack>
    </FormDialog>
  );
}
/** Only what a person can read. */
function plain(row: Record<string, unknown>): string {
  const texts = Object.entries(row).filter(([k, v]) => typeof v === "string" && v.trim() && !/(^|_)id$|^file$/.test(k));
  return texts.map(([k, v]) => `${k.replaceAll("_", " ")}: ${v as string}`).join("\n") || "Nothing to read.";
}
