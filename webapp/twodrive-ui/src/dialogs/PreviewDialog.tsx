import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, IconButton, PdfView, PictureView, Text } from "@twodb/blocks";
import { Download, File as FileIcon, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, formatDate, previewKind } from "../domain.ts";
import { useNodeActions } from "../hooks/actions.ts";
import { LoadingRows } from "../parts/Status.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

const TEXT_LIMIT = 1024 * 1024;

export function PreviewDialog({ node, onClose }: { node: NodeInfo; onClose(): void }) {
  const { host } = useDrive();
  const actions = useNodeActions();
  const problem = useActionError();
  const [url, setUrl] = useState<string>();
  const kind = previewKind(node);
  const preview = useQuery({
    queryKey: ["nodes", "preview", node.id],
    queryFn: async () => {
      const link = await host.call("twodrive.file.preview", { node_id: node.id, image: kind === "image" ? "large" : null });

      const blob = await host.readFile(link.url);
      return { kind: "inline" as const, blob };
    },
    enabled: kind !== "download",
    staleTime: 60_000,
    gcTime: 60_000,
  });
  useEffect(() => {
    if (!preview.data || preview.data.kind !== "inline") return;
    if (!["audio", "video"].includes(kind)) return;
    const object = URL.createObjectURL(preview.data.blob);
    setUrl(object);
    return () => { URL.revokeObjectURL(object); setUrl(undefined); };
  }, [preview.data, kind]);
  const text = useQuery({ queryKey: ["nodes", "preview-text", node.id, preview.data?.kind === "inline" ? preview.data.blob : null], enabled: kind === "text" && preview.data?.kind === "inline", queryFn: async () => {
    if (preview.data?.kind !== "inline") return "";
    if (preview.data.blob.size > TEXT_LIMIT) throw new Error("This text file is too large for inline preview. Download it instead.");
    return preview.data.blob.text();
  } });
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent size="app">
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="td-preview-header"><div className="min-w-0 flex-1"><DialogHeader><DialogTitle>{node.name}</DialogTitle><DialogDescription>{formatBytes(node.size)} · {node.mime || "Unknown type"} · Modified {formatDate(node.updated_at)}</DialogDescription></DialogHeader></div><IconButton label={node.starred ? "Remove star" : "Add star"} size="xl" active={node.starred} onClick={() => void actions.star(node).catch(problem)}><Star fill={node.starred ? "currentColor" : "none"} /></IconButton><Button variant="secondary" size="lg" onClick={() => void actions.download(node).catch(problem)}><Download /><span className="hidden sm:inline">Download</span></Button></div>
      <div className="td-preview-body">
        {kind === "download" ? <DownloadOnly node={node} download={() => void actions.download(node).catch(problem)} /> : preview.error ? <Alert tone="danger" title="Preview unavailable">{preview.error instanceof Error ? preview.error.message : "This file could not be read."} Download the original instead.</Alert> : !preview.data || preview.isPending ? <LoadingRows /> : kind === "image" ? <PictureView file={preview.data.blob} name={node.name} /> : kind === "pdf" ? <PdfView file={preview.data.blob} name={node.name} /> : kind === "text" ? text.error ? <Alert tone="danger">{text.error instanceof Error ? text.error.message : "Text could not be read."}</Alert> : text.data === undefined ? <LoadingRows /> : <pre className="td-text-preview" tabIndex={0} aria-label={`Text content of ${node.name}`}>{text.data}</pre> : kind === "audio" && url ? <div className="td-media-preview"><FileIcon aria-hidden /><audio controls src={url} aria-label={`Audio preview of ${node.name}`}>Your browser cannot play this audio. Download the original.</audio></div> : kind === "video" && url ? <video controls src={url} aria-label={`Video preview of ${node.name}`} className="max-h-full max-w-full">Your browser cannot play this video. Download the original.</video> : <LoadingRows />}
      </div>
      <div className="td-preview-footer"><Text variant="caption">Drive ID and permissions are checked again for every preview and download. Short-lived links stay in memory only.</Text><Button variant="ghost" size="compact" onClick={onClose}>Close preview</Button></div>
    </div>
  </DialogContent></Dialog>;
}

function DownloadOnly({ node, download }: { node: NodeInfo; download(): void }) {
  return <div className="td-download-only"><FileIcon aria-hidden /><Text as="h2" variant="title">Preview is not available for this format</Text><Text variant="muted" align="center">Unknown and active formats are never rendered inline. Download the original to open it in an appropriate application.</Text><Button onClick={download}><Download />Download {node.name}</Button></div>;
}
