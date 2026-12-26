import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FilePicker, Input, Text } from "@twodb/blocks";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { useDrive } from "../context.tsx";
import { formatBytes } from "../domain.ts";
import { UploadPreflight } from "../parts/UploadPreflight.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export function ReplaceDialog({ node, onClose }: { node: NodeInfo; onClose(): void }) {
  const { drive, start } = useDrive();
  const [file, setFile] = useState<File | null>(null);
  const [phrase, setPhrase] = useState("");
  if (file) return <UploadPreflight files={[file]} emptyFolders={[]} destination={{ driveId: node.drive_id, parentId: node.parent_id, drive: drive(node.drive_id) }} maxBytes={start.max_file_bytes} replace={{ node, confirmed: phrase === "REPLACE" }} onClose={onClose} />;
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent size="md" scroll="body">
    <DialogHeader><DialogTitle>Replace “{node.name}”?</DialogTitle><DialogDescription>Choose new content, then explicitly confirm the replacement. Ordinary uploads never do this automatically.</DialogDescription></DialogHeader>
    <Alert tone="danger" title="Old content cannot be restored">New bytes must finish uploading before metadata switches. Once switched, the previous content is permanently discarded; there is no version history or trash copy.</Alert>
    <Field label="Type “REPLACE” to confirm" htmlFor="replace-confirm"><Input id="replace-confirm" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" /></Field>
    <FilePicker onFiles={(files) => setFile(files[0] ?? null)}>{(open) => <Button disabled={phrase !== "REPLACE"} onClick={open}><RefreshCw />Choose replacement file</Button>}</FilePicker>
    <Text variant="caption">Current size: {formatBytes(node.size)}. The selected replacement may have a different size and browser MIME type.</Text>
    <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button></DialogFooter>
  </DialogContent></Dialog>;
}
