import { AskDialog } from "@twodb/app-kit";
import { EmptyState, IconButton, PageHeader, Row, Rows, Select } from "@twodb/blocks";
import { Folder, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { FolderInfo } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { EditFolder } from "../parts/folder.tsx";

export function FoldersPage() {
  const { shared, spaces, me, host } = useDecode();
  const [edit, setEdit] = useState<FolderInfo>();
  const [remove, setRemove] = useState<FolderInfo>();
  const move = useQuickAction((q: { id: FolderInfo["folder"]["id"]; space: FolderInfo["space"] }) => host.hub!.call("decode.folder.move", q), ["shared"]);
  const nameOf = ({ folder: f }: FolderInfo) => f.title ?? f.name;
  const mine = shared!.folders.filter((f) => f.folder.user_id === me?.user).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const worker = (id: string) => shared!.workers.find((w) => w.id === id)?.name ?? "?";
  return (
    <>
      <PageHeader title="Folders" description="Where your agents work. A folder is in one space, which decides the skills, servers and sub-agents of its sessions." />
      {mine.length ? (
        <Rows>
          {mine.map((f) => (
            <Row
              key={f.folder.id}
              media={<Folder />}
              title={nameOf(f)}
              description={`${f.folder.path} on ${worker(f.folder.worker_id)}`}
              actions={
                <>
                  <Select aria-label={`Space of ${nameOf(f)}`} size="sm" span="xs" value={f.space} onValueChange={(space) => move.run({ id: f.folder.id, space: space as FolderInfo["space"] })} options={spaces.map((s) => ({ value: s.id, label: s.name }))} />
                  <IconButton label={`Edit ${nameOf(f)}`} onClick={() => setEdit(f)}><Pencil /></IconButton>
                  <IconButton label={`Remove ${nameOf(f)}`} variant="danger" onClick={() => setRemove(f)}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={<Folder />} title="No folders yet" description="They are added when you start a session." />
      )}
      {edit ? <EditFolder of={edit} memory onClose={() => setEdit(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Remove ${nameOf(remove)}?`} submit="Remove" areas={["shared"]} run={() => host.hub!.call("decode.folder.remove", { id: remove.folder.id })} onClose={() => setRemove(undefined)}>
          Only from the list. Its files and sessions stay on the machine.
        </AskDialog>
      ) : null}
    </>
  );
}
