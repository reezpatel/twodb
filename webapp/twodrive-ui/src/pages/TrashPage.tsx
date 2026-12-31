import type { DriveId } from "../domain.ts";
import { Alert, Button, EmptyState, Field, Page, Select, Stack, Text } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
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
  const [params, setParams] = useSearchParams();
  const inspect = (node: import("../api/twodrive.ts").NodeInfo) => { const next = new URLSearchParams(params); next.set("details", node.id); setParams(next); };
  const drive = managed.find((candidate) => candidate.id === driveId);
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="flex items-center justify-between gap-3"><Text as="h1" type="heading-5">Trash</Text>{drive ? <Button variant="outlineDanger" disabled={!trash.items.length} onClick={() => setDialog({ kind: "empty-trash", drive })}><Trash2 />Empty trash</Button> : null}</div>
    <Field label="Drive" htmlFor="trash-drive" className="max-w-sm"><Select id="trash-drive" value={driveId ?? ""} onValueChange={(value) => { setDriveId(value ? value as DriveId : null); selection.clear(); }} options={[{ value: "", label: "All accessible S3 drives" }, ...managed.map((item) => ({ value: item.id, label: item.name }))]} /></Field>
    {selection.selected.size ? <div className="td-selection-bar"><Text type="body-bold">{selection.selected.size} selected</Text><span className="td-selection-spacer" /><Button variant="secondary" size="compact" onClick={() => setDialog({ kind: "restore", nodes: trash.items.filter((node) => selection.selected.has(node.id)) })}>Restore</Button><Button variant="danger" size="compact" onClick={() => setDialog({ kind: "delete", nodes: trash.items.filter((node) => selection.selected.has(node.id)), permanent: true, mounted: false })}>Delete permanently</Button></div> : null}
    {trash.error && !trash.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void trash.refetch() }}>{trash.error instanceof Error ? trash.error.message : "Trash could not be read."}</Alert> : trash.isPending ? <LoadingRows /> : trash.items.length ? <>
      <NodeBrowser nodes={trash.items} selected={selection.selected} onSelect={selection.select} onSelectAll={() => selection.all(trash.items.map((node) => node.id))} onOpen={(node) => setDialog({ kind: "restore", nodes: [node] })} onInspect={inspect} onPreview={() => {}} view="list" trash />
      {trash.next ? <Button variant="secondary" className="self-center" loading={trash.isFetchingNextPage} onClick={() => void trash.loadMore()}>Load more trash</Button> : null}
    </> : <EmptyState size="md" icon={<Trash2 />} title="Trash is empty" description={driveId ? "There are no deleted items in this drive." : "Deleted files and folders from My Files and shared drives will appear here."} />}
  </Stack></Page>;
}
