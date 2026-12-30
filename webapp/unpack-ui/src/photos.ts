import { HostError, newId } from "@twodb/app-kit/lib";
import { PHOTO_BYTES } from "./data.ts";
import type { ItemPhotoRow, NewPhoto, PreparedPhoto } from "./types.ts";

export const ACCEPTED_PHOTOS = "image/jpeg,image/png,image/webp";
const MAX_EDGE = 2560;
const QUALITY = 0.86;

function decode(file: File): Promise<ImageBitmap> {
  if (!("createImageBitmap" in window)) return Promise.reject(new HostError("photo.unsupported", "This browser cannot safely resize images; the validated original will be used."));
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

async function canvasBlob(canvas: HTMLCanvasElement, kind: "image/jpeg" | "image/webp"): Promise<Blob | null> {
  if ("convertToBlob" in canvas && typeof canvas.convertToBlob === "function") {
    return (canvas as HTMLCanvasElement & { convertToBlob(options: { type: string; quality: number }): Promise<Blob> }).convertToBlob({ type: kind, quality: QUALITY });
  }
  return new Promise((resolve) => canvas.toBlob(resolve, kind, QUALITY));
}

/** Browser decoding applies orientation; encoding to a new canvas drops source metadata. */
export async function preparePhoto(source: File): Promise<PreparedPhoto> {
  if (!source.size) throw new HostError("unpack.invalid", `${source.name || "That photo"} is empty.`);
  if (source.size > PHOTO_BYTES) throw new HostError("file.too_large", `${source.name || "That photo"} is over 8 MB. Choose a smaller image.`);
  if (!(["image/jpeg", "image/png", "image/webp"] as string[]).includes(source.type)) throw new HostError("unpack.invalid", `${source.name || "That file"} is not JPEG, PNG or WebP.`);
  try {
    const bitmap = await decode(source);
    try {
      if (!bitmap.width || !bitmap.height) throw new HostError("unpack.invalid", `${source.name} has no readable image.`);
      const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      // A PNG is kept only when no resize is needed; JPEG/WebP re-encoding strips metadata.
      if (scale === 1 && source.type === "image/png") return { file: source, name: source.name, kind: "image/png", size: source.size };
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new HostError("photo.unsupported", "This browser cannot prepare the photo.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const kind = source.type === "image/webp" ? "image/webp" : "image/jpeg";
      const blob = await canvasBlob(canvas, kind);
      if (!blob || blob.type !== kind) throw new HostError("photo.unsupported", "This browser could not safely encode the photo.");
      if (!blob.size || blob.size > PHOTO_BYTES) throw new HostError("file.too_large", "The compressed photo is still over 8 MB.");
      const extension = kind === "image/jpeg" ? "jpg" : "webp";
      const name = `${source.name.replace(/\.[^.]+$/, "") || "photo"}.${extension}`;
      return { file: new File([blob], name, { type: kind }), name, kind, size: blob.size };
    } finally {
      bitmap.close();
    }
  } catch (error) {
    if (error instanceof HostError && !["photo.unsupported"].includes(error.code)) {
      // If decoding itself failed, never upload a claimed image blindly.
      if (error.code === "unpack.invalid" || error.code === "file.too_large") throw error;
    }
    if (error instanceof HostError && error.code === "unpack.invalid") throw error;
    // No reliable canvas: the original already passed strict kind/size checks.
    return { file: source, name: source.name, kind: source.type as ItemPhotoRow["kind"], size: source.size };
  }
}

export async function preparePhotos(files: File[]): Promise<{ ready: PreparedPhoto[]; errors: string[] }> {
  const ready: PreparedPhoto[] = [];
  const errors: string[] = [];
  // Decode sequentially to bound memory on phones and low-memory browser tabs.
  for (const file of files) {
    try {
      ready.push(await preparePhoto(file));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `${file.name} could not be prepared.`);
    }
  }
  return { ready, errors };
}

export function asNewPhoto(photo: PreparedPhoto): NewPhoto {
  return { ...photo, id: newId<"ItemPhotoRow">(), fileId: newId<"File">() };
}
export function asPlacePhoto(photo: PreparedPhoto): PreparedPhoto & { fileId: NewPhoto["fileId"] } {
  return { ...photo, fileId: newId<"File">() };
}

export function createPhoto(name: string, kind: ItemPhotoRow["kind"], data: Blob): NewPhoto {
  const file = new File([data], name, { type: kind });
  return { file, name, kind, size: file.size, id: newId<"ItemPhotoRow">(), fileId: newId<"File">() };
}
