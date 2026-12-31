import type { DriveId, NodeId } from "../domain.ts";
import { Alert, DestinationPicker, Field, Select, Text } from "@twodb/blocks";
import { useMemo, useState } from "react";
import { useDrive } from "../context.tsx";
import { useFolder } from "../hooks/nodes.ts";
import { operationKey } from "../domain.ts";
import { ActionForm } from "../parts/ActionForm.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function TransferDialog({ nodes, mode, onClose }: { nodes: NodeInfo[]; mode: "move" | "copy"; onClose(): void }) {
  const { host, drives, refresh, start } = useDrive();
  const [driveId, setDriveId] = useState<DriveId>(nodes[0]?.drive_id ?? start.my_files.id);
  const [parent, setParent] = useState<NodeId | null>(null);
  const [selectedParent, setSelectedParent] = useState<NodeId | null>(null);
  const [path, setPath] = useState<{ id: NodeId | null; name: string }[]>([{ id: null, name: "Drive root" }]);
  const destination = useFolder(driveId, parent, "name", "asc");
  const sourceDrive = drives.find((drive) => drive.id === nodes[0]?.drive_id);
  const targetDrive = drives.find((drive) => drive.id === driveId);
  const destinations = useMemo(() => destination.items.filter((node) => node.kind === "folder").map((node) => ({ id: node.id as string, name: node.name, disabled: node.role === "view" || nodes.some((source) => source.id === node.id) })), [destination.items, nodes]);
  const crossIntoShared = mode === "move" && sourceDrive?.kind === "personal" && targetDrive?.kind === "shared";
  const chosen = path.find((part) => part.id === selectedParent);
  const chosenLabel = selectedParent === null ? targetDrive?.name ?? "Drive root" : chosen?.name ?? "Selected folder";
  const onRun = async () => {
    await host.call(mode === "move" ? "twodrive.nodes.move" : "twodrive.nodes.copy", { ids: nodes.map((node) => node.id), destination_drive_id: driveId, destination_parent_id: selectedParent, operation_key: operationKey(mode) });
    await refresh();
  };
  return <ActionForm title={`${mode === "move" ? "Move" : "Copy"} ${nodes.length} ${nodes.length === 1 ? "item" : "items"}`} description={mode === "copy" ? "Copies have independent content and do not inherit member shares or public links." : "Choose a live, authorized destination. Existing names are never silently replaced."} submit={mode === "move" ? "Move items" : "Start copy"} onClose={onClose} onRun={onRun} size="lg">
    {crossIntoShared ? <Alert tone="warning" title="A wider audience will have access">Workspace members of the shared drive will be able to see these files. Existing public links may stop working when moving between drives.</Alert> : null}
    {mode === "move" && sourceDrive?.kind === "shared" && targetDrive?.kind === "personal" ? <Alert tone="warning">The destination’s audience and inherited permissions differ. Review sharing after the move.</Alert> : null}
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <Field label="Destination drive" htmlFor="destination-drive"><Select id="destination-drive" value={driveId} onValueChange={(value) => { setDriveId(value as DriveId); setParent(null); setSelectedParent(null); setPath([{ id: null, name: "Drive root" }]); }} options={drives.filter((drive) => !drive.read_only && drive.role !== "view" && drive.state !== "removed").map((drive) => ({ value: drive.id, label: drive.name }))} /></Field>
      <Text variant="caption">Destination: <strong>{chosenLabel}</strong></Text>
    </div>
    <DestinationPicker rootLabel={targetDrive?.name ?? "Drive root"} path={path} folders={destinations} selected={selectedParent} loading={destination.isPending} loadingMore={destination.isFetchingNextPage} loadMore={destination.next ? () => void destination.loadMore() : undefined} onSelect={(id) => { setSelectedParent(id); if (id !== path.at(-1)?.id) { const folder = destinations.find((folder) => folder.id === id); if (folder) setPath([...path, { id, name: folder.name }]); } }} onOpen={(id) => { const folder = destinations.find((folder) => folder.id === id); if (id && !folder) return; setParent(id); setSelectedParent(id); const existing = path.findIndex((part) => part.id === id); setPath(existing >= 0 ? path.slice(0, existing + 1) : id && folder ? [...path, { id, name: folder.name }] : [{ id: null, name: "Drive root" }]); }} />
    {destination.error ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void destination.refetch() }}>The destination folders could not be read.</Alert> : null}
    {targetDrive?.kind === "mount" ? <Alert tone="neutral">Host changes can be asynchronous. Track their actual state under Activity; completed work is not rolled back on cancellation.</Alert> : null}
  </ActionForm>;
}
