import type { NodeId } from "../domain.ts";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@twodb/blocks";
import { FileUp, FolderUp, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useDrive, useActionError } from "../context.tsx";
import { useFolder } from "../hooks/nodes.ts";
import { cleanName } from "../domain.ts";
import { formatBytes } from "../domain.ts";
import { uploadPath } from "../transfers/entries.ts";
import type { DriveInfo, NodeInfo } from "../api/twodrive.ts";
import type { DriveId } from "../domain.ts";

export function UploadPreflight({ files, emptyFolders, destination, maxBytes, replace, onClose }: {
  files: File[];
  emptyFolders: string[];
  destination: { driveId: DriveId; parentId: NodeId | null; drive?: DriveInfo };
  maxBytes: number | null;
  replace?: { node: NodeInfo; confirmed: boolean };
  onClose(): void;
}) {
  const { uploads, setDialog } = useDrive();
  const problem = useActionError();
  const [busy, setBusy] = useState(false);
  const [renames, setRenames] = useState<Record<string, string>>({});
  const listing = useFolder(destination.driveId, destination.parentId, "name", "asc");
  const siblings = new Map(listing.items.map((node) => [node.name.normalize("NFC").toLocaleLowerCase(), node]));
  const nested = files.some((file) => uploadPath(file).includes("/")) || emptyFolders.length > 0;
  const paths = new Set<string>();
  const duplicates = files.filter((file) => {
    const normalized = uploadPath(file).normalize("NFC").toLocaleLowerCase();
    if (paths.has(normalized)) return true;
    paths.add(normalized);
    return false;
  });
  const conflicts = nested || replace ? [] : files.filter((file) => siblings.has(cleanName(file.name).toLocaleLowerCase()));
  const oversized = files.filter((file) => maxBytes !== null && file.size > maxBytes);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const canStart = !oversized.length && !duplicates.length && files.length <= 1000 && (!!files.length || emptyFolders.length > 0) && (!replace || replace.confirmed) && conflicts.every((file) => {
    const chosen = renames[uploadPath(file)];
    return !!chosen && !siblings.has(chosen.normalize("NFC").toLocaleLowerCase());
  });
  const start = async () => {
    setBusy(true);
    try {
      const chosen = files.map((file) => {
        const name = renames[uploadPath(file)];
        return name ? new File([file], cleanName(name), { type: file.type, lastModified: file.lastModified }) : file;
      });
      await uploads.add(chosen, destination, { emptyFolders, replaceTarget: replace?.confirmed ? replace.node.id : undefined }); onClose();
    }
    catch (error) { problem(error); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
    <DialogContent size="lg" scroll="body">
      <DialogHeader><DialogTitle>{nested ? "Upload this folder structure?" : `Upload ${files.length} ${files.length === 1 ? "file" : "files"}?`}</DialogTitle><DialogDescription>Into {destination.drive?.name ?? "this folder"}. Nothing is uploaded until you confirm.</DialogDescription></DialogHeader>
      <div className="td-upload-summary"><div><strong>{files.length}</strong><span>files</span></div><div><strong>{formatBytes(total)}</strong><span>total</span></div><div><strong>{nested ? new Set(files.map((file) => uploadPath(file).split("/").slice(0, -1).join("/"))).size + emptyFolders.length : 0}</strong><span>folders</span></div></div>
      {oversized.length ? <Alert tone="danger" icon={<TriangleAlert />} title={`${oversized.length} ${oversized.length === 1 ? "file is" : "files are"} over the limit`}>{maxBytes === null ? "This server has no additional per-file limit." : `Each file can be at most ${formatBytes(maxBytes)}. Remove the oversized files and choose the batch again.`}</Alert> : null}
      {files.length > 1000 ? <Alert tone="danger">One batch can contain at most 1,000 files. Split the folder into smaller uploads.</Alert> : null}
      {duplicates.length ? <Alert tone="danger">This selection contains duplicate normalized paths, including {uploadPath(duplicates[0]!)}. Rename or remove duplicates before starting; nothing will be merged or replaced.</Alert> : null}
      <div className="td-preflight-list" aria-label="Files to upload">{files.slice(0, 30).map((file) => <div key={uploadPath(file)}><FileUp aria-hidden /><span>{uploadPath(file)}</span><small>{formatBytes(file.size)}</small></div>)}{files.length > 30 ? <p>And {files.length - 30} more…</p> : null}</div>
      {replace ? <Alert tone="danger" title={`Replace “${replace.node.name}” permanently`}>The old content cannot be restored after the new upload is verified and switched. This confirmation applies only to this file.</Alert> : <Alert tone="neutral">Name conflicts are refused. Folder uploads never merge into unrelated existing folders or replace same-name files.</Alert>}
      {conflicts.length ? <Alert tone="warning" title="Resolve same-name conflicts">Choose a new name for each item, open the separate replace flow, or cancel. Folder names cannot be replaced.</Alert> : null}
      {conflicts.map((file) => {
        const path = uploadPath(file);
        const node = siblings.get(cleanName(file.name).toLocaleLowerCase())!;
        return <div key={`conflict-${path}`} className="grid gap-2 rounded-md border border-warning p-3"><div className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{path}</span>{node.kind === "file" ? <Button variant="outlineWarning" size="compact" onClick={() => { onClose(); setDialog({ kind: "replace", node }); }}>Replace instead</Button> : null}</div><label className="grid gap-1 text-xs text-ink-muted" htmlFor={`rename-upload-${path}`}>Upload with a different name<Input id={`rename-upload-${path}`} value={renames[path] ?? ""} onChange={(event) => setRenames((before) => ({ ...before, [path]: event.target.value }))} placeholder="A unique new filename" /></label></div>;
      })}
      <DialogFooter><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={!canStart || listing.isPending} loading={busy} onClick={() => void start()}>{nested ? <FolderUp /> : <FileUp />}{replace ? "Replace after upload" : "Start upload"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
