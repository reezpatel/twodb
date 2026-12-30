import { useCallback, useSyncExternalStore } from "react";
import type { PinId } from "../types.ts";

export interface PendingPinAttachment {
  id: string;
  name: string;
  size: number;
  kind: string;
  status: "uploading" | "error";
  progress: number;
  file?: File;
}

let pending: { board: string; pin: PinId; files: PendingPinAttachment[] } | null = null;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
const read = () => pending;
const notify = () => listeners.forEach((listener) => listener());

/** Only this web session can offer the original File object for a retry. */
export function reportPinAttachmentFailures(board: string, pin: PinId, files: File[]) {
  pending = files.length ? { board, pin, files: files.map((file, index) => ({ id: `quick-add-${index}-${file.lastModified}`, name: file.name, size: file.size, kind: file.type, status: "error", progress: 0, file })) } : null;
  notify();
}

export function usePendingPinAttachments(board: string, pin: PinId) {
  const current = useSyncExternalStore(listen, read, () => null);
  const files = current?.board === board && current.pin === pin ? current.files : [];
  const clear = useCallback((id: string) => {
    if (!pending || pending.board !== board || pending.pin !== pin) return;
    const files = pending.files.filter((file) => file.id !== id);
    pending = files.length ? { ...pending, files } : null;
    notify();
  }, [board, pin]);
  return { files, clear };
}
