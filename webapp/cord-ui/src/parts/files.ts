import { useQuery } from "@tanstack/react-query";
import { newId } from "@twodb/app-kit";
import type { AttachmentRow, PersonRow } from "../api/cord.ts";
import type { Host } from "../host.ts";
import { blurredText } from "../lib/preview.ts";
import type { NewFile } from "../lib/store.ts";
import { useCord, useStore } from "./context.tsx";

export const LARGEST = 100 * 1024 * 1024;
export const MOST_FILES = 30;
/** What browsers can show. SVG is not a picture here, as it is a small program. */
export const isPicture = (kind: string) => /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(kind);
export const isVideo = (kind: string) => /^video\/(mp4|webm|ogg|quicktime)$/i.test(kind);
/** The server makes smaller ones only of these. */
const hasSmaller = (kind: string) => /^image\/(png|jpe?g|gif|webp)$/i.test(kind);

export interface FilePlace {
  table: string;
  key: string;
  file: string;
}
const linkOf = (host: Host, at: FilePlace, name: string, image: "small" | "large" | null) => host.call("kernel.file.download_link", { table: at.table, key: [at.key], file: at.file, name, image });

/** Files of a page are in memory once. */
function usePicture(at: FilePlace | null, name: string, version: "small" | "large" | null, on: boolean, tries = 1) {
  const { host } = useCord();
  return useQuery({
    queryKey: ["file", at?.file, version],
    enabled: on && !!at,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: tries,
    queryFn: async () => {
      const blob = await linkOf(host, at!, name, version)
        // A small one cannot be made of every picture.
        .catch((e) => (version ? linkOf(host, at!, name, null) : Promise.reject(e)))
        .then((link) => host.readFile(link));
      return URL.createObjectURL(blob);
    },
  });
}
/** The picture of a person or group. The others hear of a new one before it has arrived, so they ask for about two minutes. */
export function useAvatar(at: FilePlace | null): string | undefined {
  return usePicture(at, "picture", "small", !!at, 8).data;
}
export const placeOfPerson = (p: PersonRow | undefined): FilePlace | null => (p?.picture ? { table: "cord__person", key: p.id, file: p.picture } : null);

/** What is needed to show the picture of an attachment. One that is being sent from here is shown from memory. */
export function useAttachment(a: AttachmentRow, version: "small" | "large", on = true): { src?: string; failed: boolean; waiting: boolean; progress?: number; error?: string } {
  const upload = useStore((s) => s.uploads.get(a.id));
  const local = upload?.file.local;
  const there = a.arrived || !!upload?.done;
  const shown = usePicture(a.file ? { table: "cord__attachment", key: a.id, file: a.file } : null, a.name, hasSmaller(a.kind) ? version : null, on && there && !local && isPicture(a.kind));
  return {
    src: isPicture(a.kind) ? (local ?? shown.data) : undefined,
    failed: !!shown.error || !!upload?.error,
    waiting: !there && !upload,
    progress: upload && !upload.done && !upload.error ? upload.progress : undefined,
    error: upload?.error,
  };
}
/** An address that can be played or saved. It works for five minutes. */
export async function fileLink(host: Host, a: Pick<AttachmentRow, "id" | "file" | "name">): Promise<string> {
  return linkOf(host, { table: "cord__attachment", key: a.id, file: a.file! }, a.name, null);
}
export const saveFile = async (host: Host, a: Pick<AttachmentRow, "id" | "file" | "name">) => host.openFile(await fileLink(host, a));

//== Files that are going to be sent
const small = (width: number, height: number, most: number) => {
  const part = Math.min(1, most / Math.max(width, height));
  return [Math.max(1, Math.round(width * part)), Math.max(1, Math.round(height * part))] as const;
};
function blurred(source: CanvasImageSource, width: number, height: number): string {
  const [w, h] = small(width, height, 100);
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = canvas.getContext("2d", { willReadFrequently: true })!;
  c.drawImage(source, 0, 0, w, h);
  return blurredText(w, h, c.getImageData(0, 0, w, h).data);
}
const once = (e: EventTarget, good: string, ms = 8000) =>
  new Promise<void>((ok, no) => {
    const timer = setTimeout(() => no(new Error("timeout")), ms);
    e.addEventListener(good, () => (clearTimeout(timer), ok()), { once: true });
    e.addEventListener("error", () => (clearTimeout(timer), no(new Error("error"))), { once: true });
  });

/** Kinds as the server takes them: `text/plain` without anything after it. */
export const plainKind = (kind: string) => {
  const k = kind.split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(k) && k.length <= 100 ? k : "application/octet-stream";
};
const plainName = (name: string) => {
  const clean = name.replace(/\p{Cc}/gu, " ").trim() || "File";
  if (clean.length <= 200) return clean;
  const end = clean.match(/\.[^.]{1,10}$/)?.[0] ?? "";
  return clean.slice(0, 200 - end.length) + end;
};
/** Looks into a file: how large its picture is, and how it looks blurred. What cannot be read is sent as it is. */
export async function newFile(data: File): Promise<NewFile> {
  const file: NewFile = { id: newId<"AttachmentRow">(), data, name: plainName(data.name), kind: plainKind(data.type), width: null, height: null, millis: null, preview: "" };
  try {
    if (isPicture(file.kind)) {
      const picture = await createImageBitmap(data);
      [file.width, file.height] = [picture.width, picture.height];
      file.preview = blurred(picture, picture.width, picture.height);
      picture.close();
      file.local = URL.createObjectURL(data);
    } else if (isVideo(file.kind)) {
      const url = URL.createObjectURL(data);
      const video = Object.assign(document.createElement("video"), { muted: true, preload: "auto", src: url });
      await once(video, "loadeddata");
      [file.width, file.height] = [video.videoWidth || null, video.videoHeight || null];
      if (Number.isFinite(video.duration)) file.millis = Math.round(video.duration * 1000);
      if (video.videoWidth) file.preview = blurred(video, video.videoWidth, video.videoHeight);
      video.removeAttribute("src");
      URL.revokeObjectURL(url);
    }
  } catch {
    // Then it is only a file.
  }
  return file;
}
