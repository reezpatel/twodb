import { Alert, Badge, Breadcrumb, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, EmptyState, IconButton, Page, PdfView, PictureView, Stack, Text } from "@twodb/blocks";
import { Archive, ArrowRight, Check, Download, File as FileIcon, Folder, Globe2, LayoutGrid, Link2Off, List, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatBytes, formatDate, previewKind } from "../domain.ts";
import { NodeIcon } from "../parts/NodeIcon.tsx";
import { exchangePublicSecret, publicArchive, publicArchiveStatus, publicArchiveUrl, publicBlob, publicBootstrap, publicFileUrl, type PublicArchive, type PublicBootstrap, type PublicNode } from "./api.ts";

/** Standalone entry: it never loads account, workspace, member, recent or star data. */
export function PublicDrive() {
  const [booting, setBooting] = useState(true);
  const [problem, setProblem] = useState<unknown>();
  useEffect(() => {
    document.title = "Shared with you · TwoDrive";
    let alive = true;
    exchangePublicSecret(location.hash).then(({ url }) => {
      // Remove the long-lived bearer before loading data or creating browser history entries.
      history.replaceState(null, "", url || `${location.pathname}${location.search}`);
    }).then(() => { if (alive) setBooting(false); }).catch((error) => { if (alive) { setProblem(error); setBooting(false); } });
    return () => { alive = false; };
  }, []);
  if (booting) return <PublicShell><div className="td-public-center" role="status"><RefreshCw className="animate-spin motion-reduce:animate-none" aria-hidden /><Text>Opening the shared link…</Text></div></PublicShell>;
  if (problem) return <PublicShell><Unavailable onRetry={() => location.reload()} /></PublicShell>;
  return <PublicShell><Browser /></PublicShell>;
}

function PublicShell({ children }: { children: React.ReactNode }) {
  return <div className="td-public-shell"><header className="td-public-header"><a className="td-public-brand" href="/twodrive/" aria-label="TwoDrive home"><span className="td-logo">D</span><strong>TwoDrive</strong></a><Badge tone="neutral"><Globe2 />Read-only shared link</Badge></header>{children}</div>;
}

function Browser() {
  const [locationKey, setLocationKey] = useState(() => `${location.pathname}${location.search}`);
  const params = new URLSearchParams(location.search);
  const nodeId = params.get("node") ?? undefined;
  const [view, setView] = useState<"grid" | "list">("list");
  const [data, setData] = useState<PublicBootstrap>();
  const [pages, setPages] = useState<PublicNode[]>([]);
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<PublicNode | null>(null);
  const [archive, setArchive] = useState<PublicArchive | null>(null);
  const load = useCallback(async (cursor?: string | null) => {
    setLoading(true); setError(undefined);
    try {
      const next = await publicBootstrap(nodeId, cursor);
      setData(next); setPages((before) => cursor ? [...before, ...next.items] : next.items);
    } catch (error) { setError(error); } finally { setLoading(false); }
  }, [nodeId]);
  useEffect(() => { document.title = data ? `${data.root.name} · TwoDrive` : "Shared with you · TwoDrive"; }, [data]);
  const go = (id?: string | null) => {
    const url = new URL(location.href);
    if (id) url.searchParams.set("node", id); else url.searchParams.delete("node");
    history.pushState(null, "", `${url.pathname}${url.search}`);
    setLocationKey(`${url.pathname}${url.search}`);
    setPreview(null); setArchive(null); setData(undefined); setPages([]); setError(undefined); setLoading(true);
  };
  useEffect(() => {
    const back = () => { setLocationKey(`${location.pathname}${location.search}`); setData(undefined); setPages([]); setError(undefined); setLoading(true); };
    addEventListener("popstate", back); return () => removeEventListener("popstate", back);
  }, []);
  useEffect(() => { void load(); }, [locationKey, load]);
  if (error && !data) return <Unavailable onRetry={() => void load()} />;
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="td-page-heading"><div className="min-w-0"><Breadcrumb items={[{ label: data?.root.name ?? "Shared item", onOpen: () => go(null) }, ...(data?.breadcrumb.slice(1) ?? []).map((part) => ({ label: part.name, onOpen: () => go(part.id) }))]} /><div className="mt-3 flex flex-wrap items-center gap-3"><h1 className="td-page-title">{data?.breadcrumb.at(-1)?.name ?? data?.root.name ?? "Shared files"}</h1><Badge tone="success"><ShieldCheck />Read only</Badge></div><p className="td-page-description">Shared with you through TwoDrive. No sign-in is needed; you can browse, preview and download only what this link permits.</p></div><Button size="lg" disabled={!data || loading} onClick={() => { const id = data?.breadcrumb.at(-1)?.id ?? data?.root.id; if (id) void publicArchive(id).then(setArchive).catch(setError); }}><Archive />Download ZIP</Button></div>
    {data?.expires_at ? <Alert tone="neutral">This link expires {formatDate(data.expires_at)}. Folder contents reflect their current shared location.</Alert> : null}
    <div className="td-toolbar"><Text variant="caption">{pages.length} {pages.length === 1 ? "item" : "items"}{data?.next ? " loaded · more available" : ""}</Text><div className="flex items-center gap-1"><IconButton label="Refresh shared items" size="lg" onClick={() => void load()}><RefreshCw /></IconButton><IconButton label="List view" size="lg" active={view === "list"} onClick={() => setView("list")}><List /></IconButton><IconButton label="Grid view" size="lg" active={view === "grid"} onClick={() => setView("grid")}><LayoutGrid /></IconButton></div></div>
    {loading && !data ? <Loading /> : pages.length ? <><PublicItems items={pages} view={view} open={(node) => node.kind === "folder" ? go(node.id) : setPreview(node)} />{data?.next ? <Button variant="secondary" className="self-center" loading={loading} onClick={() => void load(data.next)}>Load more</Button> : null}</> : data?.root.kind === "file" ? <EmptyState size="md" icon={<FileIcon />} title={data.root.name} description="A single file was shared with you." action={<div className="flex flex-wrap justify-center gap-2"><Button onClick={() => setPreview(data.root)}>Preview file</Button><Button variant="secondary" onClick={() => location.assign(publicFileUrl(data.root.id, true))}><Download />Download</Button></div>} /> : <EmptyState size="md" icon={<Folder />} title="This folder is empty" description="There are currently no shared files or folders here. Check back later if the owner adds something." />}
    {error ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void load() }}>{error instanceof Error ? error.message : "This shared folder could not be read."}</Alert> : null}
    <footer className="td-public-note"><ShieldCheck /><span>Your access is limited to this shared item and its current contents. Member identities, workspace activity and other drives are not visible.</span></footer>
    {preview ? <Preview node={preview} onClose={() => setPreview(null)} /> : null}
    {archive ? <ArchiveProgress archive={archive} onChange={setArchive} onClose={() => setArchive(null)} /> : null}
  </Stack></Page>;
}

function PublicItems({ items, view, open }: { items: PublicNode[]; view: "grid" | "list"; open(node: PublicNode): void }) {
  if (view === "list") return <div className="td-public-list">{items.map((node) => <div className="td-public-row" key={node.id}><button className="td-node-open" onClick={() => open(node)}><NodeIcon node={node} /><span><strong>{node.name}</strong><small>{node.kind === "folder" ? "Folder" : node.mime || "File"}</small></span></button><span className="td-public-size">{node.kind === "file" ? formatBytes(node.size) : "—"}</span><span className="td-public-date">{formatDate(node.updated_at)}</span><IconButton label={`Download ${node.name}`} size="lg" onClick={() => node.kind === "file" ? location.assign(publicFileUrl(node.id, true)) : open(node)}>{node.kind === "folder" ? <ArrowRight /> : <Download />}</IconButton></div>)}</div>;
  return <div className="td-file-grid">{items.map((node) => <article className="td-file-card" key={node.id}><div className="td-card-top"><Badge size="sm">{node.kind === "folder" ? "Folder" : "File"}</Badge><IconButton label={node.kind === "folder" ? `Open ${node.name}` : `Download ${node.name}`} size="md" onClick={() => node.kind === "folder" ? open(node) : location.assign(publicFileUrl(node.id, true))}>{node.kind === "folder" ? <ArrowRight /> : <Download />}</IconButton></div><button className="td-card-open" onClick={() => open(node)}><span className="td-file-illustration"><NodeIcon node={node} /></span><span className="td-card-name">{node.name}</span><span className="td-card-meta">{node.kind === "file" ? formatBytes(node.size) : "Open folder"}</span></button><div className="td-card-bottom"><span>{formatDate(node.updated_at)}</span><ArrowRight className="td-public-open-arrow" /></div></article>)}</div>;
}

function Preview({ node, onClose }: { node: PublicNode; onClose(): void }) {
  const kind = previewKind(node);
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (kind === "download") return; let alive = true; publicBlob(publicFileUrl(node.id)).then((value) => { if (alive) setBlob(value); }).catch((e) => { if (alive) setError(e); }); return () => { alive = false; }; }, [node.id, kind]);
  const url = useMemo(() => blob && ["audio", "video"].includes(kind) ? URL.createObjectURL(blob) : undefined, [blob, kind]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const download = <Button onClick={() => location.assign(publicFileUrl(node.id, true))}><Download />Download</Button>;
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent size="app"><div className="flex min-h-0 flex-1 flex-col"><div className="td-preview-header"><DialogHeader><DialogTitle>{node.name}</DialogTitle><DialogDescription>{formatBytes(node.size)} · Shared read-only</DialogDescription></DialogHeader>{download}</div><div className="td-preview-body">{kind === "download" ? <div className="td-download-only"><FileIcon /><Text as="h2" variant="heading">Download this file</Text><Text variant="muted">This file type is not shown inline. Download the original to open it in another application.</Text>{download}</div> : error ? <Alert tone="danger" title="Preview unavailable">The original is still available to download.</Alert> : !blob ? <Loading /> : kind === "image" ? <PictureView file={blob} name={node.name} /> : kind === "pdf" ? <PdfView file={blob} name={node.name} /> : kind === "text" ? <TextPreview blob={blob} name={node.name} /> : kind === "audio" && url ? <div className="td-media-preview"><audio controls src={url}>Your browser cannot play this audio.</audio></div> : kind === "video" && url ? <div className="td-media-preview"><video controls src={url}>Your browser cannot play this video.</video></div> : null}</div><div className="td-preview-footer"><Text variant="caption">{formatBytes(node.size)} · {node.mime || "Unknown type"}</Text>{download}</div></div></DialogContent></Dialog>;
}

function TextPreview({ blob, name }: { blob: Blob; name: string }) {
  const [text, setText] = useState<string>();
  useEffect(() => { if (blob.size > 1024 * 1024) return; void blob.text().then(setText); }, [blob]);
  if (blob.size > 1024 * 1024) return <Alert tone="neutral">This text file is too large for inline preview. Download it instead.</Alert>;
  return text === undefined ? <Loading /> : <pre className="td-text-preview" tabIndex={0} aria-label={`Text content of ${name}`}>{text}</pre>;
}

function ArchiveProgress({ archive, onChange, onClose }: { archive: PublicArchive; onChange(value: PublicArchive): void; onClose(): void }) {
  useEffect(() => {
    if (!["queued", "running"].includes(archive.state)) return;
    const timer = setInterval(() => { void publicArchiveStatus(archive.id).then(onChange).catch(() => undefined); }, 1500);
    return () => clearInterval(timer);
  }, [archive, onChange]);
  const ready = archive.state === "ready";
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent size="md"><DialogHeader><DialogTitle>{ready ? "Your ZIP is ready" : "Preparing your download"}</DialogTitle><DialogDescription>{ready ? "The server has finished gathering the currently shared files." : "Keep this window open. Folder hierarchy is preserved in the archive."}</DialogDescription></DialogHeader><div className="td-public-archive"><div className="flex size-8 items-center justify-center rounded-full bg-success/10 text-success"><Check /></div><Text type="body-bold">{archive.files_done} of {archive.files_total || "…"} files · {formatBytes(archive.bytes_done)}</Text>{["failed", "expired", "cancelled"].includes(archive.state) ? <Alert tone="danger">{archive.error ?? "This archive is no longer available. Create a new one."}</Alert> : ready ? <Button size="lg" onClick={() => { location.assign(publicArchiveUrl(archive.id)); onClose(); }}><Download />Download ZIP</Button> : <Text variant="caption">The server is preparing the archive. Do not refresh while it works.</Text>}</div></DialogContent></Dialog>;
}

function Loading() { return <div className="td-public-center" role="status"><RefreshCw className="animate-spin motion-reduce:animate-none" aria-hidden /><Text variant="muted">Loading shared items…</Text></div>; }
function Unavailable({ onRetry }: { onRetry(): void }) {
  return <Page width="narrow" padding="lg"><div className="td-public-unavailable"><span className="td-public-unavailable-icon"><Link2Off /></span><Text variant="label">TwoDrive shared link</Text><h1 className="td-page-title">This link isn’t available</h1><p className="td-page-description">It may be incomplete, expired, revoked, or its contents may no longer be shared. Ask the sender for a new link.</p><Button variant="secondary" onClick={onRetry}><RefreshCw />Try again</Button></div></Page>;
}
