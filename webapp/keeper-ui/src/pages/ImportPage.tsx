import { messageOf, newId } from "@twodb/app-kit";
import { Alert, Button, Card, CardContent, Field, Input, KeeperTransferStatus, Page, PageHeader, Select, Stack, Text } from "@twodb/blocks";
import { CheckSquare2, FileJson, FileUp, FolderInput, Import, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useKeeper } from "../context.tsx";
import { IMPORT_BYTES, formatBytes } from "../domain.ts";
import { useLibrary, useRefresh } from "../hooks.ts";
import type { FolderId, ImportStatus } from "../types.ts";

export function ImportPage({ embedded = false }: { embedded?: boolean }) {
  const { data, demo } = useKeeper();
  const library = useLibrary();
  const refresh = useRefresh();
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState("html");
  const [folder, setFolder] = useState("");
  const [duplicates, setDuplicates] = useState("preserve");
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stopped = useRef(false);
  useEffect(() => () => { stopped.current = true; }, []);
  useEffect(() => {
    if (!status || !["queued", "running"].includes(status.state)) return;
    let active = true;
    const poll = async () => {
      try { const next = await data.importStatus(status.id); if (active && !stopped.current) setStatus(next); }
      catch (cause) { if (active && !stopped.current) setError(messageOf(cause)); }
    };
    const timer = setInterval(() => void poll(), 1_500);
    void poll();
    return () => { active = false; clearInterval(timer); };
  }, [status?.id, status?.state, data]);
  const choose = (chosen: File | null) => {
    setFile(chosen); setStatus(null); setError("");
    if (chosen) {
      if (chosen.size > IMPORT_BYTES) setError(`This file is ${formatBytes(chosen.size)}. Imports are limited to ${formatBytes(IMPORT_BYTES)}.`);
      else if (chosen.name.toLocaleLowerCase().endsWith(".json")) setFormat("json_v1");
      else setFormat("html");
    }
  };
  const run = async () => {
    if (!file) { setError("Choose a Netscape bookmark HTML or Keeper JSON file."); return; }
    if (file.size > IMPORT_BYTES) { setError(`Choose a file no larger than ${formatBytes(IMPORT_BYTES)}.`); return; }
    setBusy(true); setError("");
    try {
      const content = await file.text();
      const result = await data.importFile({ id: newId<"Import">(), format: format as "html" | "json_v1", name: file.name, content, folder: (folder || null) as FolderId | null, duplicates: duplicates as "preserve" | "skip_exact_duplicates" });
      setStatus(result);
      if (["complete", "failed", "cancelled"].includes(result.state)) await refresh();
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const complete = status && ["complete", "failed", "cancelled"].includes(status.state);
  useEffect(() => { if (complete) void refresh(); }, [complete, status?.id]);
  return (
    <Page as={embedded ? "div" : "main"} width="narrow" padding={embedded ? "md" : "lg"} className="mx-auto">
      {embedded ? null : <PageHeader title="Import bookmarks" description="Bring in Netscape bookmark HTML or Keeper JSON v1. Imported HTML and remote markup are always treated as text." />}
      <Stack gap="md">
        {demo ? <Alert tone="info" title="Labelled demo import">The demo validates and returns an in-memory result. It does not parse your file or send it anywhere.</Alert> : null}
        <Alert tone="info" icon title="Duplicate rows are preserved by default">Skip exact duplicates only if you explicitly choose it. Keeper never merges bookmark identities by normalized URL.</Alert>
        <Card><CardContent className="p-5"><Stack gap="md">
          <Field label="Bookmark file" hint={`HTML or JSON · at most ${formatBytes(IMPORT_BYTES)} · validated by the server before a bounded write`}>
            <Input type="file" accept=".html,.htm,.json,text/html,application/json" disabled={busy} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
          </Field>
          {file ? <div className="flex items-center gap-3 rounded-md border border-outline bg-paper p-3"><FileUp className="size-5 shrink-0 text-ink-muted" /><div className="min-w-0 flex-1"><Text type="body-bold" truncate>{file.name}</Text><Text variant="tiny">{formatBytes(file.size)}</Text></div>{file.size <= IMPORT_BYTES ? <CheckSquare2 className="size-5 text-success" /> : null}</div> : null}
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Format"><Select value={format} onValueChange={setFormat} options={[{ value: "html", label: "Netscape bookmark HTML", icon: <Import /> }, { value: "json_v1", label: "Keeper JSON · version 1", icon: <FileJson /> }]} /></Field><Field label="Destination"><Select value={folder} onValueChange={setFolder} disabled={!library.data} options={[{ value: "", label: "Unsorted" }, ...(library.data?.folders ?? []).filter((f) => !f.archived).map((f) => ({ value: f.id as string, label: f.name }))]} /></Field></div>
          <Field label="Duplicate handling"><Select value={duplicates} onValueChange={setDuplicates} options={[{ value: "preserve", label: "Preserve every imported row" }, { value: "skip_exact_duplicates", label: "Offer skip exact duplicates" }]} /></Field>
          {library.error ? <Text role="alert" variant="danger">{messageOf(library.error)}</Text> : null}
          {error ? <Alert tone="danger" title="Import did not complete">{error}</Alert> : null}
          <Button size="lg" loading={busy} disabled={!file || file.size > IMPORT_BYTES || !!library.error} onClick={() => void run()}><FileUp /> Start checked import</Button>
          <Text variant="tiny" className="inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5" />The file is read only after you start. Progress below comes from the import job, never a simulated timer.</Text>
        </Stack></CardContent></Card>
        {status ? <KeeperTransferStatus kind="import" fileName={file?.name} state={status.state} total={status.total} completed={status.completed} failed={status.failed} created={status.summary.created} skipped={status.summary.skipped} errors={status.summary.errors} /> : null}
        {status?.state === "complete" ? <Button variant="outline" onClick={() => { setStatus(null); setFile(null); }}><FolderInput /> Import another file</Button> : null}
      </Stack>
    </Page>
  );
}
