import { messageOf, newId } from "@twodb/app-kit";
import { Alert, Button, Card, CardContent, Field, KeeperTransferStatus, Page, PageHeader, Select, Stack, Switch, Text } from "@twodb/blocks";
import { FileJson, FileOutput, FolderOutput, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useKeeper } from "../context.tsx";
import { useLibrary } from "../hooks.ts";
import type { FolderId, ImportStatus } from "../types.ts";

export function ExportPage({ embedded = false }: { embedded?: boolean }) {
  const { data, demo } = useKeeper();
  const library = useLibrary();
  const [format, setFormat] = useState("html");
  const [folder, setFolder] = useState("");
  const [archived, setArchived] = useState(false);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!status || !["queued", "running"].includes(status.state)) return;
    let active = true;
    const poll = async () => { try { const next = await data.exportStatus(status.id); if (active) setStatus(next); } catch (cause) { if (active) setError(messageOf(cause)); } };
    const timer = setInterval(() => void poll(), 1_500); void poll();
    return () => { active = false; clearInterval(timer); };
  }, [status?.id, status?.state, data]);
  const run = async () => {
    setBusy(true); setError(""); setStatus(null);
    try { const result = await data.exportLibrary({ id: newId<"Import">(), format: format as "html" | "json_v1", folder: (folder || null) as FolderId | null, include_archived: archived }); setStatus(result); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const download = async () => {
    if (!status) return;
    setDownloading(true); setError("");
    try {
      const link = await data.downloadExport(status.id);
      const anchor = document.createElement("a");
      anchor.href = link.url; anchor.download = `keeper-export.${format === "html" ? "html" : "json"}`; anchor.rel = "noopener noreferrer";
      document.body.append(anchor); anchor.click(); anchor.remove();
    } catch (cause) { setError(messageOf(cause)); } finally { setDownloading(false); }
  };
  return (
    <Page as={embedded ? "div" : "main"} width="narrow" padding={embedded ? "md" : "lg"} className="mx-auto">
      {embedded ? null : <PageHeader title="Export your library" description="Download portable Netscape bookmark HTML or complete Keeper JSON v1 through an owner-checked, expiring link." />}
      <Stack gap="md">
        {demo ? <Alert tone="info" title="Labelled demo export">The downloaded demo file is not your library. Production exports come only from the completed hub job.</Alert> : null}
        <Card><CardContent className="p-5"><Stack gap="md">
          <Field label="Export format" hint="HTML is suitable for browsers. JSON preserves Keeper notes, tags, folders and source metadata."><Select value={format} onValueChange={setFormat} options={[{ value: "html", label: "Netscape bookmark HTML", icon: <FileOutput /> }, { value: "json_v1", label: "Keeper JSON · version 1", icon: <FileJson /> }]} /></Field>
          <Field label="Folder scope" hint="All folders or one selected folder subtree"><Select value={folder} onValueChange={setFolder} disabled={!library.data} options={[{ value: "", label: "Entire private library" }, ...(library.data?.folders ?? []).filter((f) => !f.archived).map((f) => ({ value: f.id as string, label: f.name }))]} /></Field>
          <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-outline p-3"><Switch checked={archived} onCheckedChange={setArchived} /><span><Text type="body-bold">Include archived bookmarks</Text><Text variant="caption">Recovery metadata remains subject to the selected format’s capabilities.</Text></span></label>
          {library.error ? <Alert tone="danger">{messageOf(library.error)}</Alert> : null}
          {error ? <Alert tone="danger" title="Export did not complete">{error}</Alert> : null}
          <Button size="lg" loading={busy} disabled={!!library.error} onClick={() => void run()}><FolderOutput /> Create export</Button>
          <Text variant="tiny" className="inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5" />The download button appears only after the server reports completion. Export files expire and are never public objects.</Text>
        </Stack></CardContent></Card>
        {status ? <KeeperTransferStatus kind="export" fileName={`Keeper ${format === "html" ? "HTML" : "JSON"} export`} state={status.state} total={status.total} completed={status.completed} failed={status.failed} errors={status.summary.errors} onDownload={() => void download()} downloading={downloading} /> : null}
        {status?.state === "complete" ? <Alert tone="success" icon title="Export is ready">Use Download export in the status card. A new signed link is requested when you click; no permanent URL is embedded here.</Alert> : null}
      </Stack>
    </Page>
  );
}
