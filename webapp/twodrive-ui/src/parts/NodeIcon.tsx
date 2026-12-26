import type { NodeInfo } from "../api/twodrive.ts";
import { File, FileArchive, FileAudio, FileCode2, FileImage, FileText, FileVideo, Folder } from "lucide-react";
import type { ComponentType } from "react";

export function NodeIcon({ node, className }: { node: Pick<NodeInfo, "kind" | "mime" | "name">; className?: string }) {
  const Icon = node.kind === "folder" ? Folder : iconFor(node.mime, node.name);
  return <Icon aria-hidden className={className} />;
}

function iconFor(mime: string, name: string): ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }> {
  if (mime.startsWith("image/")) return FileImage;
  if (mime.startsWith("audio/")) return FileAudio;
  if (mime.startsWith("video/")) return FileVideo;
  if (mime.includes("zip") || /\.(zip|tar|gz|7z|rar)$/i.test(name)) return FileArchive;
  if (mime.startsWith("text/") || mime.includes("json") || /\.(tsx?|jsx?|css|html?|rs|py|sh|sql)$/i.test(name)) return FileCode2;
  if (mime.includes("pdf") || /\.(docx?|txt|md)$/i.test(name)) return FileText;
  return File;
}

export function kindLabel(node: NodeInfo): string {
  if (node.kind === "folder") return "Folder";
  const extension = node.name.includes(".") ? node.name.split(".").at(-1)?.toUpperCase() : undefined;
  return extension && extension.length <= 6 ? `${extension} file` : node.mime || "File";
}
