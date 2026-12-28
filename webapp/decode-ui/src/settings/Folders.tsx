import { AskDialog, TextDialog } from "@twodb/app-kit";
import { EmptyState, IconButton, PageHeader, Row, Rows, Select } from "@twodb/blocks";
import { Folder, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { FolderInfo } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";

export function FoldersPage() {
  const { shared, spaces, me, host } = useDecode();
  const [rename, setRename] = useState<FolderInfo>();
  const [remove, setRemove] = useState<FolderInfo>();
  const move = useQuickAction((q: { id: FolderInfo["folder"]["id"]; space: FolderInfo["space"] }) => host.hub!.call("decode.folder.move", q), ["shared"]);
  const mine = shared!.folders.filter((f) => f.folder.user_id === me?.user).sort((a, b) => a.folder.name.localeCompare(b.folder.name));
  const worker = (id: string) => shared!.workers.find((w) => w.id === id)?.name ?? "?";
  return (
    <>
      <PageHeader title="Folders" description="Where your agents work. A folder is in one space, which decides the skills, servers and sub-agents of its sessions. Folders with the same name share their memory." />
      {mine.length ? (
        <Rows>
          {mine.map((f) => (
            <Row
              key={f.folder.id}
              media={<Folder />}
              title={f.folder.name}
              description={`${f.folder.path} on ${worker(f.folder.worker_id)}`}
              actions={
                <>
                  <Select aria-label={`Space of ${f.folder.name}`} size="sm" span="xs" value={f.space} onValueChange={(space) => move.run({ id: f.folder.id, space: space as FolderInfo["space"] })} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
                  <IconButton label={`Rename ${f.folder.name}`} onClick={() => setRename(f)}><Pencil /></IconButton>
                  <IconButton label={`Remove ${f.folder.name}`} variant="danger" onClick={() => setRemove(f)}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={<Folder />} title="No folders yet" description="They are added when you start a session." />
      )}
      {rename ? <TextDialog title="Rename the folder" label="Name" submit="Rename" start={rename.folder.name} areas={["shared", "memory"]} run={(name) => host.hub!.call("decode.folder.rename", { id: rename.folder.id, name })} onClose={() => setRename(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Remove ${remove.folder.name}?`} submit="Remove" areas={["shared"]} run={() => host.hub!.call("decode.folder.remove", { id: remove.folder.id })} onClose={() => setRemove(undefined)}>
          Only from the list. Its files and sessions stay on the machine.
        </AskDialog>
      ) : null}
    </>
  );
}
