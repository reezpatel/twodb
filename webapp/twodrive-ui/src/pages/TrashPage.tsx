import type { DriveId } from "../domain.ts";
import { Alert, Button, EmptyState, Field, Page, Select, Stack, Text } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useDrive } from "../context.tsx";
import { usePagedNodes } from "../hooks/paged.ts";
import { useSelection } from "../hooks/view.ts";
import { NodeBrowser } from "../parts/NodeBrowser.tsx";
import { LoadingRows } from "../parts/Status.tsx";

export function TrashPage() {
  const { drives, setDialog } = useDrive();
  const managed = drives.filter((drive) => drive.kind !== "mount");
  const [driveId, setDriveId] = useState<DriveId | null>(null);
  const trash = usePagedNodes("trash", driveId);
  const selection = useSelection();
  const drive = managed.find((candidate) => candidate.id === driveId);
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="td-page-heading"><div><Text variant="label">30-day recovery</Text><h1 className="td-page-title mt-2">Trash</h1><p className="td-page-description">S3-backed items keep their bytes and permissions until restored or permanently deleted.</p></div>{drive ? <Button variant="outlineDanger" disabled={!trash.items.length} onClick={() => setDialog({ kind: "empty-trash", drive })}><Trash2 />Empty trash</Button> : null}</div>
    <Alert tone="neutral">Mount deletions never appear here: they directly affect host files after a permanent-delete confirmation. Expired S3 trash is purged oldest first.</Alert>
    <Field label="Drive" htmlFor="trash-drive" className="max-w-sm"><Select id="trash-drive" value={driveId ?? ""} onValueChange={(value) => { setDriveId(value ? value as DriveId : null); selection.clear(); }} options={[{ value: "", label: "All accessible S3 drives" }, ...managed.map((item) => ({ value: item.id, label: item.name }))]} /></Field>
    {selection.selected.size ? <div className="td-selection-bar"><Text type="body-bold">{selection.selected.size} selected</Text><span className="td-selection-spacer" /><Button variant="secondary" size="compact" onClick={() => setDialog({ kind: "restore", nodes: trash.items.filter((node) => selection.selected.has(node.id)) })}>Restore</Button><Button variant="danger" size="compact" onClick={() => setDialog({ kind: "delete", nodes: trash.items.filter((node) => selection.selected.has(node.id)), permanent: true, mounted: false })}>Delete permanently</Button></div> : null}
    {trash.error && !trash.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void trash.refetch() }}>{trash.error instanceof Error ? trash.error.message : "Trash could not be read."}</Alert> : trash.isPending ? <LoadingRows /> : trash.items.length ? <>
      <Text variant="caption">{trash.items.length} trash roots loaded · independently trashed descendants retain their own deadlines.</Text>
      <NodeBrowser nodes={trash.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(trash.items.map((node) => node.id))} onOpen={(node) => setDialog({ kind: "restore", nodes: [node] })} onPreview={() => {}} view="list" trash />
      {trash.next ? <Button variant="secondary" className="self-center" loading={trash.isFetchingNextPage} onClick={() => void trash.loadMore()}>Load more trash</Button> : null}
    </> : <EmptyState size="md" icon={<Trash2 />} title="Trash is empty" description={driveId ? "There are no deleted items in this drive." : "Deleted files and folders from My Files and shared drives will appear here."} />}
  </Stack></Page>;
}
