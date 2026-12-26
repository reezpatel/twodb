import { Alert, Field, Input, Text } from "@twodb/blocks";
import { useState } from "react";
import { useDrive } from "../context.tsx";
import { cleanName, daysLeft, operationKey } from "../domain.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { DriveInfo, NodeInfo } from "../api/twodrive.ts";

export function DeleteDialog({ nodes, permanent, mounted, onClose }: { nodes: NodeInfo[]; permanent: boolean; mounted: boolean; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [confirmed, setConfirmed] = useState("");
  const phrase = mounted ? "DELETE HOST FILES" : permanent ? "DELETE FOREVER" : "";
  const names = nodes.slice(0, 3).map((node) => `“${node.name}”`).join(", ");
  return <ActionForm title={mounted ? "Permanently delete host files?" : permanent ? "Delete permanently?" : `Move ${nodes.length === 1 ? "item" : `${nodes.length} items`} to trash?`} description={mounted ? "This directly deletes files on the server or NAS. It cannot be undone." : permanent ? "The selected content and its physical bytes will be permanently removed. This cannot be undone." : "S3-backed items stay restorable for 30 days and continue to count toward physical usage."} submit={mounted || permanent ? "Delete permanently" : "Move to trash"} danger={mounted || permanent} onClose={onClose} disabled={!!phrase && confirmed !== phrase} onRun={async () => {
    if (mounted || permanent) await host.call("twodrive.nodes.delete", { node_ids: nodes.map((node) => node.id), mounted_permanent: mounted, operation_key: operationKey("delete") });
    else await host.call("twodrive.nodes.trash", { node_ids: nodes.map((node) => node.id), operation_key: operationKey("trash") });
    await refresh();
  }}>
    <Alert tone={mounted || permanent ? "danger" : "warning"} title={mounted ? "No TwoDrive trash. No version history." : permanent ? "This is the point of no return" : "30-day recovery"}>{names}{nodes.length > 3 ? ` and ${nodes.length - 3} more` : ""}. {mounted ? "Deleting a folder deletes its complete host subtree." : permanent ? "Public links to deleted targets stop working." : "Folders retain their subtree when restored, except independently trashed descendants."}</Alert>
    {phrase ? <Field label={`Type “${phrase}” to confirm`} htmlFor="delete-confirm"><Input id="delete-confirm" value={confirmed} onChange={(event) => setConfirmed(event.target.value)} autoComplete="off" /></Field> : null}
  </ActionForm>;
}

export function RestoreDialog({ nodes, onClose }: { nodes: NodeInfo[]; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [names, setNames] = useState<Record<string, string>>({});
  const [renameConflicts, setRenameConflicts] = useState(false);
  const oneDrive = new Set(nodes.map((node) => node.drive_id)).size === 1;
  return <ActionForm title={`Restore ${nodes.length === 1 ? `“${nodes[0]!.name}”` : `${nodes.length} items`}`} description="Items return to their original live same-drive parent when possible. If it is gone, choose a destination from the move flow after restoring." submit="Restore" onClose={onClose} disabled={!oneDrive} onRun={async () => {
    await host.call("twodrive.nodes.restore", { node_ids: nodes.map((node) => node.id), names: renameConflicts ? Object.fromEntries(nodes.map((node) => [node.id, cleanName(names[node.id] ?? node.name)])) : undefined, operation_key: operationKey("restore") });
    await refresh();
  }}>
    {!oneDrive ? <Alert tone="danger">Restore one drive at a time so the destination remains unambiguous.</Alert> : <Alert tone="neutral">Restore refuses a same-name conflict instead of merging or overwriting. Enable the optional names below to resolve a conflict explicitly.</Alert>}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={renameConflicts} onChange={(event) => setRenameConflicts(event.target.checked)} />Provide explicit restore names</label>
    {renameConflicts ? nodes.map((node) => <Field key={node.id} label={`Restored name for ${node.name}`} htmlFor={`restore-${node.id}`}><Input id={`restore-${node.id}`} value={names[node.id] ?? node.name} onChange={(event) => setNames((before) => ({ ...before, [node.id]: event.target.value }))} /></Field>) : null}
    {nodes[0]?.original_path ? <Text variant="caption">Original location: {nodes[0].original_path}</Text> : null}
    {nodes[0]?.trashed_at ? <Text variant="caption">{daysLeft(nodes[0].trashed_at)} days remain before automatic deletion.</Text> : null}
  </ActionForm>;
}

export function EmptyTrashDialog({ drive, onClose }: { drive: DriveInfo; onClose(): void }) {
  const { host, refresh } = useDrive();
  const [phrase, setPhrase] = useState("");
  return <ActionForm title={`Empty trash in ${drive.name}?`} description="Every item currently in this drive’s trash will be permanently deleted. Items outside trash are not affected." submit="Empty trash permanently" danger disabled={phrase !== "EMPTY TRASH"} onClose={onClose} onRun={async () => {
    await host.call("twodrive.trash.empty", { drive_id: drive.id, operation_key: operationKey("empty-trash") });
    await refresh();
  }}><Field label="Type “EMPTY TRASH” to confirm" htmlFor="empty-trash-confirm"><Input id="empty-trash-confirm" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" /></Field></ActionForm>;
}
