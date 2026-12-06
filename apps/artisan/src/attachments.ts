/**
 * Attachment classification for chat uploads. The type comes from the file's bytes (+ extension only to tell the
 * zip-based Office formats apart) — never from the client's content-type. Anything that isn't a known document, image,
 * audio, video or valid UTF-8 text is rejected, so binaries never reach the model as garbage text.
 */

export type AttachmentKind = "pdf" | "image" | "office" | "audio" | "video" | "text";

export interface Sniffed {
  kind: AttachmentKind;
  mediaType: string;
  /** Lower-case extension without dot (office: the original format, audio: the codec name used by `input_audio`). */
  ext: string;
}

export const MAX_BYTES: Record<AttachmentKind, number> = {
  pdf: 32 * 1024 * 1024,
  image: 5 * 1024 * 1024, // Anthropic's per-image cap
  office: 25 * 1024 * 1024,
  audio: 20 * 1024 * 1024,
  video: 20 * 1024 * 1024, // inline base64 — providers cap whole requests around 20 MB
  text: 512 * 1024, // ~130k tokens; larger files belong on the runner
};

export const OFFICE_EXTENSIONS = ["docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf"] as const;
const ZIP_OFFICE = new Set(["docx", "xlsx", "pptx", "odt", "ods", "odp"]);
const OLE_OFFICE = new Set(["doc", "xls", "ppt"]);

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString("latin1");
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

function hasBinaryControl(head: Buffer): boolean {
  for (const c of head) if (c < 0x09 || (c > 0x0d && c < 0x20 && c !== 0x1b)) return true;
  return false;
}

const TEXT_TYPES: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  html: "text/html",
  xml: "application/xml",
};

export function sniffAttachment(b: Buffer, filename: string): Sniffed | null {
  const ext = extOf(filename);
  if (b.length === 0) return null;

  if (ascii(b, 0, 5) === "%PDF-") return { kind: "pdf", mediaType: "application/pdf", ext: "pdf" };

  // images
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: "image", mediaType: "image/png", ext: "png" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", mediaType: "image/jpeg", ext: "jpg" };
  if (ascii(b, 0, 4) === "GIF8") return { kind: "image", mediaType: "image/gif", ext: "gif" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { kind: "image", mediaType: "image/webp", ext: "webp" };

  // office: legacy OLE2 container, zip container (extension decides), RTF
  const isZip = b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05);
  const isOle = b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (isZip && ZIP_OFFICE.has(ext)) return { kind: "office", mediaType: "application/octet-stream", ext };
  if (isOle && OLE_OFFICE.has(ext)) return { kind: "office", mediaType: "application/octet-stream", ext };
  if (ascii(b, 0, 5) === "{\\rtf") return { kind: "office", mediaType: "application/rtf", ext: "rtf" };

  // audio
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE") return { kind: "audio", mediaType: "audio/wav", ext: "wav" };
  if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return { kind: "audio", mediaType: "audio/mpeg", ext: "mp3" };
  if (ascii(b, 0, 4) === "OggS") return { kind: "audio", mediaType: "audio/ogg", ext: "ogg" };
  if (ascii(b, 0, 4) === "fLaC") return { kind: "audio", mediaType: "audio/flac", ext: "flac" };
  // ISO base media (mp4 / m4a / mov): brand decides audio vs video
  if (ascii(b, 4, 8) === "ftyp") {
    const brand = ascii(b, 8, 12);
    if (brand === "M4A " || brand === "M4B ") return { kind: "audio", mediaType: "audio/mp4", ext: "m4a" };
    if (brand === "qt  ") return { kind: "video", mediaType: "video/quicktime", ext: "mov" };
    return { kind: "video", mediaType: "video/mp4", ext: "mp4" };
  }
  // EBML (webm / mkv)
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return { kind: "video", mediaType: ext === "mkv" ? "video/x-matroska" : "video/webm", ext: ext === "mkv" ? "mkv" : "webm" };

  // text: no control bytes in the head (NUL, \x01-\x08, \x0e-\x1f except ESC) and valid UTF-8 throughout
  if (!hasBinaryControl(b.subarray(0, 8192))) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(b);
      return { kind: "text", mediaType: TEXT_TYPES[ext] ?? "text/plain", ext };
    } catch {
      /* not UTF-8 → binary */
    }
  }
  return null;
}

/** Kind of a stored attachment, from its media type (what `MessageAttachment.mediaType` holds). */
export function kindOfMedia(mediaType: string): AttachmentKind {
  if (mediaType === "application/pdf") return "pdf";
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType.startsWith("video/")) return "video";
  return "text";
}

export interface ModelCaps {
  vision: boolean;
  audio: boolean;
  video: boolean;
}

/**
 * Input modalities from the catalog. Images: an empty/unknown list counts as supported so uncatalogued models aren't
 * blocked. Audio and video are rarer, so they need an explicit entry.
 */
export function modelCaps(m: { inputModalities?: string[] } | undefined): ModelCaps {
  const mods = m?.inputModalities ?? [];
  return { vision: mods.length === 0 || mods.includes("image"), audio: mods.includes("audio"), video: mods.includes("video") };
}

export const UNSUPPORTED_MESSAGE =
  "Unsupported file type. Attach a PDF, image, Word/Excel/PowerPoint/OpenDocument/RTF file, audio, video, or a UTF-8 text file.";
