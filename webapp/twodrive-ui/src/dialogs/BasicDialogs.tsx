import { Alert, Field, Input } from "@twodb/blocks";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useDrive } from "../context.tsx";
import { cleanName, operationKey } from "../domain.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { DriveInfo, NodeInfo } from "../api/twodrive.ts";

export function NewFolderDialog({ onClose }: { onClose(): void }) {
  const { host, destination, drive, refresh } = useDrive();
  const [name, setName] = useState("");
  return <ActionForm title="New folder" description={`Create a folder in ${drive(destination.driveId)?.name ?? "this drive"}.`} submit="Create folder" onClose={onClose} disabled={!name.trim()} onRun={async () => {
    await host.call("twodrive.folder.create", { parent_id: destination.parentId ?? drive(destination.driveId)!.root_id, name: cleanName(name, "Folder name"), operation_key: operationKey("folder") });
    await refresh();
  }}><Field label="Folder name" htmlFor="new-folder-name"><Input id="new-folder-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={255} placeholder="e.g. Client documents" /></Field></ActionForm>;
}

export function NewDriveDialog({ onClose }: { onClose(): void }) {
  const { host, refresh } = useDrive();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  return <ActionForm title="Create a shared drive" description="Every workspace member can browse and edit its contents. You will be its manager." submit="Create shared drive" onClose={onClose} disabled={!name.trim()} onRun={async () => {
    const created = await host.call("twodrive.drives.create", { name: cleanName(name, "Drive name"), operation_key: operationKey("drive") });
    await refresh();
    void navigate(`/d/${created.id}`);
  }}><Field label="Drive name" htmlFor="new-drive-name"><Input id="new-drive-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Design team" /></Field></ActionForm>;
}

export function RenameNodeDialog({ node, onClose }: { node: NodeInfo; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [name, setName] = useState(node.name);
  return <ActionForm title={`Rename ${node.kind}`} description="Names must be unique among siblings. Existing content is never replaced." submit="Rename" onClose={onClose} disabled={!name.trim() || name === node.name} onRun={async () => {
    await host.call("twodrive.node.rename", { node_id: node.id, name: cleanName(name), operation_key: operationKey("rename") });
    await refresh();
  }}><Field label="New name" htmlFor="rename-node"><Input id="rename-node" autoFocus value={name} onChange={(event) => setName(event.target.value)} onFocus={(event) => event.currentTarget.select()} /></Field></ActionForm>;
}

export function RenameDriveDialog({ drive, onClose }: { drive: DriveInfo; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [name, setName] = useState(drive.name);
  return <ActionForm title="Rename shared drive" submit="Rename drive" onClose={onClose} disabled={!name.trim() || name === drive.name} onRun={async () => {
    await host.call("twodrive.drives.rename", { drive_id: drive.id, name: cleanName(name, "Drive name"), operation_key: operationKey("drive-rename") });
    await refresh();
  }}><Field label="Drive name" htmlFor="rename-drive"><Input id="rename-drive" autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field></ActionForm>;
}

export function DeleteDriveDialog({ drive, onClose }: { drive: DriveInfo; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [phrase, setPhrase] = useState("");
  const expected = `DELETE ${drive.name}`;
  return <ActionForm title="Delete this shared drive?" description="This permanently deletes the drive and all its contents. There is no undo." submit="Delete drive permanently" danger onClose={onClose} disabled={phrase !== expected} onRun={async () => {
    await host.call("twodrive.drives.delete", { drive_id: drive.id, delete_contents: true, confirmation: phrase, operation_key: operationKey("drive-delete") });
    await refresh();
  }}><Alert tone="danger">Only the shared-drive manager or an authorized recovery actor can do this.</Alert><Field label={`Type “${expected}” to confirm`} htmlFor="delete-drive-confirm"><Input id="delete-drive-confirm" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" /></Field></ActionForm>;
}
