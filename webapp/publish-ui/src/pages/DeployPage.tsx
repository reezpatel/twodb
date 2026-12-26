import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Field, Grid, Input, Meter, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { ArrowRight, Check, CloudUpload, FileArchive, FileCode2, FolderOpen, LoaderCircle, RefreshCw, RotateCcw, Search, Square, UploadCloud, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router";
import { usePublish } from "../context.tsx";
import { hashChunk, manifestsMatch, prepareDeployment, unzipInWorker, type HashProgress, type PreparedInput, type SelectedFile } from "../deploy/files.ts";
import { useDeploySessions, useRefresh, useSettings } from "../hooks.ts";
import { bytes, date, percent, uploadLimits } from "../presentation.ts";
import { MetricGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem } from "../parts/Status.tsx";
import type { ChannelInfo, DeploySessionDetails, FileSpec, ReleaseDetails } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

type Stage = "choose" | "reading" | "review" | "checking" | "uploading" | "finalizing" | "preparing" | "promoting" | "done" | "failed";

interface UploadState {
  path: string;
  state: "waiting" | "uploading" | "ready" | "failed";
  progress: number;
  error?: string;
}

const PAGE_LABEL = "Deploy build";

export function DeployPage({ siteQuery, ref, sitePath }: SiteScreenProps) {
  const { client, host } = usePublish();
  const sessions = useDeploySessions(ref);
  const settings = useSettings();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>("choose");
  const [progress, setProgress] = useState<HashProgress>();
  const [prepared, setPrepared] = useState<PreparedInput>();
  const [resume, setResume] = useState<DeploySessionDetails>();
  const [session, setSession] = useState<DeploySessionDetails>();
  const [release, setRelease] = useState<ReleaseDetails>();
  const [uploadStates, setUploadStates] = useState<Record<string, UploadState>>({});
  const [uploadBytes, setUploadBytes] = useState(0);
  const [error, setError] = useState<unknown>();
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [target, setTarget] = useState("live");
  const [previewName, setPreviewName] = useState("preview");
  const [expiryDays, setExpiryDays] = useState("7");
  const [promote, setPromote] = useState(true);
  const [resumeExpected, setResumeExpected] = useState<FileSpec[]>();
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const currentBytes = useRef<Record<string, number>>({});
  const operation = useRef(newId());
  const finalizeKey = useRef(newId());
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; abort.current?.abort(); }, []);

  const reset = () => {
    abort.current?.abort();
    setStage("choose"); setPrepared(undefined); setResume(undefined); setResumeExpected(undefined); setSession(undefined); setRelease(undefined); setError(undefined); setUploadStates({}); setUploadBytes(0); currentBytes.current = {}; operation.current = newId(); finalizeKey.current = newId();
  };

  const readFiles = async (selected: SelectedFile[], kind: "folder" | "zip") => {
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    setError(undefined); setStage("reading"); setProgress(undefined);
    try {
      const limits = uploadLimits(settings.data);
      if (!limits) throw new Error(settings.error ? `Upload limits could not be loaded: ${messageOf(settings.error)}` : "Upload limits are still loading. Try again in a moment.");
      const result = await prepareDeployment(selected, kind, { ...limits, signal: controller.signal, onProgress: setProgress });
      if (resumeExpected && !manifestsMatch(resumeExpected, result.specs)) throw new Error("This input differs from the recoverable upload session. Choose the original folder or ZIP; changed files are never mixed into an immutable session.");
      setPrepared(result); setStage("review");
    } catch (e) { if ((e as Error).name !== "AbortError") { setError(e); setStage("failed"); } }
  };

  const chooseFolder = (list: FileList | null) => {
    setError(undefined);
    const files = Array.from(list ?? []);
    if (!files.length) return;
    void readFiles(files.map((file) => ({ path: file.webkitRelativePath || file.name, file, content_type: file.type || undefined })), "folder");
  };

  const chooseZip = async (list: FileList | null) => {
    setError(undefined);
    const file = list?.[0];
    if (!file) return;
    abort.current?.abort();
    const controller = new AbortController(); abort.current = controller;
    setStage("reading"); setError(undefined); setProgress({ phase: "reading", done: 0, total: 1, bytes_done: 0, bytes_total: file.size, current: `Unpacking ${file.name} locally` });
    try {
      const entries = await unzipInWorker(file, controller.signal, uploadLimits(settings.data) ?? undefined);
      await readFiles(entries, "zip");
    } catch (e) { if ((e as Error).name !== "AbortError") { setError(e); setStage("failed"); } }
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    if (files.length === 1 && files[0]?.name.toLowerCase().endsWith(".zip")) {
      const list = new DataTransfer(); list.items.add(files[0]); void chooseZip(list.files);
    } else if (files.some((file) => file.webkitRelativePath)) chooseFolder(event.dataTransfer.files);
    else setError(new Error("This browser did not provide folder paths for the drop. Use “Choose folder” or drop a single ZIP instead."));
  };

  const uploadMissing = useCallback(async (input: PreparedInput, initial: DeploySessionDetails, existingRef = ref, only?: string) => {
    let details = only ? await client.deploy.get(existingRef, initial.session.id) : initial;
    const controller = new AbortController(); abort.current = controller;
    setSession(details); setStage("uploading"); setError(undefined);
    const states: Record<string, UploadState> = Object.fromEntries(details.files.map((file) => [file.path, { path: file.path, state: file.state === "ready" ? "ready" : "waiting", progress: file.state === "ready" ? 1 : 0 }]));
    setUploadStates(states);
    const readyBytes = input.files.filter((file) => states[file.path]?.state === "ready").reduce((sum, file) => sum + file.size, 0);
    setUploadBytes(readyBytes);
    for (const instruction of details.missing.filter((item) => !only || item.path === only)) {
      if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      const local = input.files.find((file) => file.path === instruction.path);
      if (!local) throw new Error(`${instruction.path} is missing from the reselected input.`);
      setUploadStates((old) => ({ ...old, [instruction.path]: { path: instruction.path, state: "uploading", progress: 0 } }));
      try {
        await host.sendFile(instruction.upload, local.blob, (part) => {
          const previous = currentBytes.current[instruction.path] ?? 0;
          const next = Math.floor(local.size * part);
          currentBytes.current[instruction.path] = next;
          setUploadBytes((value) => value + next - previous);
          setUploadStates((old) => ({ ...old, [instruction.path]: { path: instruction.path, state: "uploading", progress: part } }));
        }, controller.signal);
        const finished = await client.deploy.finish({ ...existingRef, session: details.session.id, path: instruction.path, attempt: instruction.attempt });
        details = finished;
        if (mounted.current) {
          setSession(finished);
          setUploadStates((old) => ({ ...old, [instruction.path]: { path: instruction.path, state: "ready", progress: 1 } }));
        }
      } catch (e) {
        setUploadStates((old) => ({ ...old, [instruction.path]: { path: instruction.path, state: "failed", progress: currentBytes.current[instruction.path] ? currentBytes.current[instruction.path]! / local.size : 0, error: messageOf(e) } }));
        throw e;
      }
    }
    return details;
  }, [client, host, ref]);

  const completeDeployment = useCallback(async (details: DeploySessionDetails, channel: ChannelInfo, shouldPromote: boolean) => {
    setStage("finalizing");
    let result = await client.deploy.finalize({ ...ref, session: details.session.id, finalize_key: finalizeKey.current });
    setRelease(result); setStage("preparing");
    while (result.release.status === "preparing") {
      if (abort.current?.signal.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, 1400));
      result = await client.releases.get(ref, result.release.id);
      setRelease(result);
    }
    if (result.release.status === "failed") throw new Error(result.release.last_error ?? "Release preparation failed.");
    // A start-requested promotion is durable server work. If the session already
    // reports it applied, never repeat it against a newer channel revision.
    if (shouldPromote) {
      const current = result.channels.find((item) => item.id === channel.id);
      if (!current || current.release_id !== result.release.id) {
        throw new Error(result.release.last_error ?? "The release is ready, but automatic promotion was not applied because the destination changed. Review the release and promote it explicitly.");
      }
    }
    setStage("done"); await refresh();
  }, [client, ref, refresh]);

  const start = async () => {
    if (!prepared || !siteQuery.data) return;
    const site = siteQuery.data;
    const controller = new AbortController(); abort.current = controller;
    setError(undefined); setStage("checking");
    try {
      let channel: ChannelInfo | undefined;
      if (resume) {
        // Recovery keeps the immutable options selected at deploy.start.
        const saved = session?.session ?? resume.session;
        setMessage(saved.message);
        setPromote(saved.promote);
        if (saved.target_channel) setTarget(saved.target_channel);
        channel = site.channels.find((c) => c.id === saved.target_channel) ?? (!saved.promote ? site.channels.find((c) => c.kind === "live") : undefined);
      } else if (target === "new") {
        channel = await client.channels.create({ ...ref, name: previewName, expires_at: Date.now() + Number(expiryDays) * 86_400_000, operation_id: newId() });
      } else channel = site.channels.find((c) => c.id === target);
      if (!channel) throw new Error("Choose a destination channel.");
      let details: DeploySessionDetails;
      if (resume) {
        details = await client.deploy.get(ref, resume.session.id);
      } else if (prepared.specs.length <= 500) {
        details = await client.deploy.start({ ...ref, operation_id: operation.current, kind: prepared.kind, message: message.trim() || undefined, files: prepared.specs, target_channel: promote ? channel.id : undefined, promote });
      } else {
        const chunks = Array.from({ length: Math.ceil(prepared.specs.length / 500) }, (_, i) => prepared.specs.slice(i * 500, i * 500 + 500));
        details = await client.deploy.start({ ...ref, operation_id: operation.current, kind: prepared.kind, message: message.trim() || undefined, manifest: { hash: prepared.manifest_hash, file_count: prepared.specs.length, original_bytes: prepared.total_bytes, chunk_count: chunks.length }, target_channel: promote ? channel.id : undefined, promote });
        for (const [index, files] of chunks.entries()) {
          if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
          await client.deploy.putChunk({ ...ref, session: details.session.id, index, files, sha256: await hashChunk(files) });
        }
        details = await client.deploy.closeManifest({ ...ref, session: details.session.id, operation_id: operation.current });
      }
      details = await uploadMissing(prepared, details);
      await completeDeployment(details, channel, resume ? details.session.promote : promote);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e); setStage("failed");
    }
  };

  const cancel = async () => {
    abort.current?.abort();
    if (session?.session.state === "collecting" && ["checking", "uploading"].includes(stage)) {
      try { await client.deploy.abort(ref, session.session.id); } catch { /* server expiry also releases temporary pins */ }
    }
    setStage(prepared ? "review" : "choose"); setError(undefined);
  };

  const resumeSession = (item: DeploySessionDetails) => {
    setResume(item); setSession(item); setPrepared(undefined); setResumeExpected(undefined); setStage("choose"); setError(new Error("Select the same folder or ZIP used for this session. Its hashes will be checked before any upload resumes."));
    void client.deploy.get(ref, item.session.id).then((details) => {
      // Missing instructions contain hashes; server-ready files do not need re-upload.
      setSession(details); setMessage(details.session.message); setPromote(details.session.promote); if (details.session.target_channel) setTarget(details.session.target_channel); setResumeExpected(details.files.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type })));
    }).catch(setError);
  };

  if (!siteQuery.data) return siteQuery.error ? <Problem error={siteQuery.error} retry={() => void siteQuery.refetch()} /> : <Loading label="Loading deployment settings…" />;
  const site = siteQuery.data;
  const limits = uploadLimits(settings.data);
  const filteredFiles = prepared?.files.filter((file) => file.path.toLowerCase().includes(search.toLowerCase())) ?? [];
  const totalUploadBytes = prepared?.total_bytes ?? 1;
  const active = !["choose", "review", "done", "failed"].includes(stage);
  const recoverable = sessions.data?.items.filter((item) => item.session.state === "collecting") ?? [];
  const readyFailed = release?.release.status === "failed";
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Deploy a finished build" description={`${site.site.name} · Files are unpacked and hashed locally. Publish does not run your build.`} actions={stage !== "choose" ? <Button variant="secondary" onClick={reset}><RotateCcw /> New deployment</Button> : undefined} />
      <DeploySteps stage={stage} />
      {error ? <Alert tone="danger" icon title={stage === "failed" ? `Stopped at ${readyFailed ? "preparation" : "this step"}` : "Deployment note"}>{messageOf(error)} {stage === "failed" && prepared ? "Your current live channel is unchanged." : ""}</Alert> : null}
      {stage === "choose" || stage === "reading" ? <>
        {recoverable.length ? <Section title="Resume an interrupted upload" description="Server sessions are recoverable, but browsers do not persist your source files. Reselect the identical input to verify its hashes."><Stack gap="md">{recoverable.map((item) => <Card key={item.session.id}><CardContent><Stack direction="row" justify="between" align="center" wrap gap="md"><Stack gap="xs"><Text>{item.session.kind === "zip" ? "ZIP" : "Folder"} · {item.session.file_count} files · {bytes(item.session.original_bytes)}</Text><Text variant="hint">Started {date(item.session.created_at)} · idle expiry {date(item.session.expires_at)}</Text></Stack><Stack direction="row" gap="sm"><Button variant="secondary" size="sm" onClick={() => resumeSession(item)}><RefreshCw /> Resume</Button><Button variant="ghost" size="sm" onClick={() => void client.deploy.abort(ref, item.session.id).then(() => sessions.refetch())}>Discard session</Button></Stack></Stack></CardContent></Card>)}</Stack></Section> : null}
        <Card><CardContent><div onDragOver={(e) => { e.preventDefault(); }} onDrop={drop}><EmptyState size="md" icon={stage === "reading" ? <LoaderCircle className="animate-spin" /> : <UploadCloud />} title={stage === "reading" ? progress?.current ?? "Reading your build" : "Drop a build folder or ZIP here"} description={stage === "reading" ? progress?.phase === "hashing" ? `${progress.done} of ${progress.total} files hashed · ${bytes(progress.bytes_done)} of ${bytes(progress.bytes_total)}` : "ZIP extraction happens in your browser, never on the public server." : "Nothing is uploaded until you review normalized paths, sizes, destination and configuration."} action={stage === "reading" ? <Button variant="secondary" onClick={() => void cancel()}><X /> Cancel reading</Button> : <Stack direction="row" gap="sm" wrap><Button onClick={() => folderInput.current?.click()} disabled={!limits}><FolderOpen /> Choose folder</Button><Button variant="secondary" onClick={() => zipInput.current?.click()} disabled={!limits}><FileArchive /> Choose ZIP</Button></Stack>} /></div></CardContent></Card>
        <input ref={folderInput} type="file" hidden aria-label="Choose a build folder" multiple webkitdirectory="" onChange={(e) => { chooseFolder(e.target.files); e.target.value = ""; }} />
        <input ref={zipInput} type="file" hidden aria-label="Choose a ZIP archive" accept=".zip,application/zip" onChange={(e) => { void chooseZip(e.target.files); e.target.value = ""; }} />
        <Alert tone="neutral" icon>Hidden files are included. Absolute paths, traversal, duplicate normalized paths, oversized inputs and unsafe archives are rejected before an upload session starts.</Alert>
      </> : null}
      {prepared && ["review", "checking", "uploading", "finalizing", "preparing", "promoting", "done", "failed"].includes(stage) ? <>
        <MetricGrid><Summary label="Files" value={prepared.files.length.toLocaleString()} /><Summary label="Original size" value={bytes(prepared.total_bytes)} /><Summary label="Manifest" value={`${prepared.manifest_hash.slice(0, 12)}…`} /><Summary label="Input" value={prepared.kind === "zip" ? "ZIP, locally unpacked" : "Folder"} /></MetricGrid>
        {prepared.warnings.map((warning) => <Alert key={warning} tone="warning" icon>{warning}</Alert>)}
        <Grid columns="split" gap="lg">
          <Card className="min-w-0"><CardHeader><CardTitle>Destination & release</CardTitle></CardHeader><CardContent><Stack gap="md">
            <Field label="Deploy message" hint="Stored as immutable release attribution."><Input value={message} onChange={(e) => setMessage(e.target.value)} disabled={active || stage === "done"} placeholder="Latest production build" /></Field>
            <Field label="Destination"><Select value={target} onValueChange={setTarget} disabled={active || stage === "done" || !!resume} options={[...site.channels.map((channel) => ({ value: channel.id, label: channel.kind === "live" ? "Live" : `Preview · ${channel.name}` })), { value: "new", label: "New expiring preview…" }]} /></Field>
            {target === "new" ? <Grid columns={1} gap="md" className="sm:grid-cols-2"><Field label="Preview name"><Input value={previewName} onChange={(e) => setPreviewName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} disabled={active} /></Field><Field label="Public expiry"><Select value={expiryDays} onValueChange={setExpiryDays} disabled={active} options={[{ value: "1/24", label: "1 hour" }, { value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} /></Field></Grid> : null}
            <Field label="After preparation"><Select value={promote ? "promote" : "prepare"} onValueChange={(v) => setPromote(v === "promote")} disabled={active || stage === "done" || !!resume} options={[{ value: "promote", label: "Promote automatically when ready" }, { value: "prepare", label: "Prepare only; promote separately" }]} /></Field>
            <Alert tone={target === "new" || site.channels.find((c) => c.id === target)?.kind === "preview" ? "info" : "neutral"} icon>{target === "new" || site.channels.find((c) => c.id === target)?.kind === "preview" ? "Anyone with this preview URL can view it until it expires. Custom domains never target previews." : "Live changes only after all files are ready and the channel revision still matches."}</Alert>
            {stage === "review" ? <Button size="lg" onClick={() => void start()} disabled={!prepared.files.length || !limits || target === "new" && !previewName.trim()}><CloudUpload /> Start deployment <ArrowRight /></Button> : null}
            {stage === "failed" && prepared && !readyFailed ? <Button onClick={() => void start()}><RefreshCw /> Retry safely</Button> : null}
          </Stack></CardContent></Card>
          <Card className="min-w-0"><CardHeader><CardTitle>Upload & preparation</CardTitle></CardHeader><CardContent><Stack gap="lg">
            <Meter label="Deployment progress" part={stage === "uploading" ? uploadBytes / totalUploadBytes : stage === "done" ? 1 : stage === "preparing" || stage === "promoting" ? release?.prepare_progress ?? 0 : undefined} value={stage === "uploading" ? `${bytes(uploadBytes)} / ${bytes(totalUploadBytes)}` : stageLabel(stage)} tone={stage === "failed" ? "danger" : stage === "done" ? "success" : "neutral"} hint={stage === "finalizing" ? "The server accepted the complete manifest. Cancellation can no longer undo finalization." : stage === "preparing" ? "Validating and precompressing immutable files. This release is not public yet." : stage === "promoting" ? "Atomically moving the selected channel and invalidating routes." : undefined} />
            {stage === "uploading" || stage === "finalizing" || stage === "preparing" || stage === "promoting" ? <Button variant="secondary" onClick={() => stage === "uploading" ? void cancel() : setStage("review")}><Square /> {stage === "uploading" ? "Cancel upload" : "Stop watching"}</Button> : null}
            {readyFailed ? <Button onClick={() => void client.releases.retryPrepare({ ...ref, release: release.release.id, operation_id: newId() }).then(async () => { const latest = await client.releases.get(ref, release.release.id); setRelease(latest); setStage(latest.release.status === "failed" ? "failed" : "done"); }).catch((e) => { setError(e); setStage("failed"); })}><RefreshCw /> Retry preparation</Button> : null}
            {stage === "done" && release ? <Alert tone="success" icon title={`Release #${release.release.number} is ready`}>{promote ? "The selected channel now points to this immutable release." : "Preparation is complete. Promote it from the release page when you are ready."}</Alert> : null}
            {release ? <Stack direction="row" gap="sm" wrap><Button variant="secondary" onClick={() => navigate(sitePath(`releases/${release.release.id}`))}>View release <ArrowRight /></Button>{!promote && stage === "done" ? <Button onClick={() => navigate(sitePath("channels"))}>Promote release</Button> : null}</Stack> : null}
          </Stack></CardContent></Card>
        </Grid>
        <Section title="Review files" description="Decoded canonical paths and real SHA-256 hashes. Search does not change what is deployed." actions={<Badge size="sm">{filteredFiles.length} shown</Badge>}>
          <Stack gap="md"><Input aria-label="Search deployment manifest paths" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search manifest paths" startIcon={<Search />} />
          {Object.keys(uploadStates).length ? <Card><CardContent><Stack gap="sm">{Object.values(uploadStates).filter((file) => file.state === "failed" || file.state === "uploading").map((file) => <Stack key={file.path} gap="xs"><Stack direction="row" justify="between"><Text>{file.path}</Text><Text variant="hint">{file.state === "failed" ? file.error : percent(file.progress)}</Text></Stack><Meter label={`Upload ${file.path}`} part={file.progress} value={file.state} tone={file.state === "failed" ? "danger" : "neutral"} />{file.state === "failed" ? <Button size="sm" variant="secondary" onClick={() => { if (!prepared || !session) return; const destination = site.channels.find((item) => item.id === session.session.target_channel) ?? site.channels.find((item) => item.kind === "live"); if (!destination) return setError(new Error("The original destination no longer exists.")); void uploadMissing(prepared, session, ref, file.path).then((details) => details.missing.length ? setSession(details) : completeDeployment(details, destination, session.session.promote)).catch((e) => { setError(e); setStage("failed"); }); }}><RefreshCw /> Retry {file.path}</Button> : null}</Stack>)}</Stack></CardContent></Card> : null}
          <Card className="min-w-0"><CardContent className="min-w-0"><Table><caption className="sr-only">Files selected for deployment</caption><TableHeader><TableRow><TableHead>Path</TableHead><TableHead>Size</TableHead><TableHead>SHA-256</TableHead><TableHead>State</TableHead></TableRow></TableHeader><TableBody>{filteredFiles.slice(0, 150).map((file) => <TableRow key={file.path}><TableCell><Stack direction="row" gap="sm" align="center"><FileCode2 /><span className="max-w-md truncate font-mono text-xs" title={file.path}>{file.path}</span></Stack></TableCell><TableCell>{bytes(file.size)}</TableCell><TableCell><span className="font-mono text-xs" title={file.sha256}>{file.sha256.slice(0, 12)}…</span></TableCell><TableCell>{uploadStates[file.path] ? <Badge size="sm" tone={uploadStates[file.path]?.state === "failed" ? "danger" : uploadStates[file.path]?.state === "ready" ? "success" : "neutral"}>{uploadStates[file.path]?.state}</Badge> : <Text variant="hint">Reviewed</Text>}</TableCell></TableRow>)}</TableBody></Table>{!filteredFiles.length ? <EmptyState size="sm" icon={<Search />} title="No manifest paths match" description="Clear the search to review every selected file. Search never changes what is deployed." action={<Button variant="secondary" size="sm" onClick={() => setSearch("")}>Clear search</Button>} /> : null}{filteredFiles.length > 150 ? <Text variant="hint">Showing the first 150 matches. The complete manifest contains all {prepared.files.length} files.</Text> : null}</CardContent></Card></Stack>
        </Section>
      </> : null}
      {stage === "failed" && !prepared ? <Button variant="secondary" onClick={reset}><RotateCcw /> Choose input again</Button> : null}
  </PublishPage>;
}

function DeploySteps({ stage }: { stage: Stage }) {
  const steps = ["Choose & hash", "Review", "Upload", "Prepare", "Promote"];
  const at = stage === "choose" || stage === "reading" ? 0 : stage === "review" ? 1 : ["checking", "uploading", "finalizing"].includes(stage) ? 2 : stage === "preparing" ? 3 : ["promoting", "done"].includes(stage) ? 4 : 1;
  return <Stack direction="row" gap="md" wrap aria-label="Deployment progress">{steps.map((label, index) => <Stack key={label} direction="row" gap="sm" align="center"><Badge tone={index < at || stage === "done" ? "success" : index === at ? "solid" : "neutral"} size="sm" icon={index < at || stage === "done" ? <Check /> : undefined}>{index + 1}. {label}</Badge>{index < steps.length - 1 ? <ArrowRight aria-hidden /> : null}</Stack>)}</Stack>;
}
function Summary({ label, value }: { label: string; value: string }) { return <Card><CardContent><Stack gap="xs"><Text variant="hint">{label}</Text><Text>{value}</Text></Stack></CardContent></Card>; }
function stageLabel(stage: Stage) { return ({ choose: "Choose input", reading: "Reading locally", review: "Ready to deploy", checking: "Checking object storage", uploading: "Uploading missing objects", finalizing: "Finalizing immutable release", preparing: "Preparing release", promoting: "Promoting channel", done: "Complete", failed: "Failed safely" })[stage]; }
