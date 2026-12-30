export interface KeeperPreviewAttachment {
  id: string;
  name: string;
  kind: string;
}

/** Videos take priority. Within each media type, the first attachment wins. */
export function keeperPreviewAttachment<T extends KeeperPreviewAttachment>(attachments: T[]): T | undefined {
  return attachments.find((file) => file.kind.toLowerCase().startsWith("video/")) ?? attachments.find((file) => file.kind.toLowerCase().startsWith("image/"));
}

export function keeperPreviewKind(file: KeeperPreviewAttachment): "image" | "video" | undefined {
  const kind = file.kind.toLowerCase();
  return kind.startsWith("video/") ? "video" : kind.startsWith("image/") ? "image" : undefined;
}
