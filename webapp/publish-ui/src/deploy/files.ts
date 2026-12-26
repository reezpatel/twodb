import type { DeployKind, FileSpec } from "../types.ts";
import { extractZip, type ZipWorkerResponse } from "./zip.worker.ts";

export interface SelectedFile {
  path: string;
  file: Blob;
  content_type?: string;
}

export interface HashedFile extends FileSpec {
  blob: Blob;
}

export interface HashProgress {
  phase: "reading" | "hashing";
  done: number;
  total: number;
  bytes_done: number;
  bytes_total: number;
  current: string;
}

export interface PreparedInput {
  kind: DeployKind;
  files: HashedFile[];
  specs: FileSpec[];
  manifest_hash: string;
  total_bytes: number;
  hidden_count: number;
  warnings: string[];
}

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

/** Canonical Publish path validation shared by folders, ZIPs, review and tests. */
export function normalizeDeployPath(input: string): string {
  if (!input || input.includes("\\") || input.startsWith("/") || /^[a-zA-Z]:/.test(input)) throw new Error(`Unsafe file path: ${input || "(empty)"}`);
  const raw = input.replace(/\/$/, "");
  const parts = raw.split("/");
  if (!raw || parts.some((p) => !p || p === "." || p === "..")) throw new Error(`Unsafe file path: ${input}`);
  const path = `/${parts.map((p) => p.normalize("NFC")).join("/")}`;
  if ([...path].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new Error(`Control characters are not allowed in file paths: ${input}`);
  if (parts.length > 64 || encoder.encode(path).length > 1024) throw new Error(`File path is too long: ${input}`);
  return path;
}

export function zipEntries(bytes: Uint8Array): SelectedFile[] {
  const entries = extractZip({ bytes: bytes.buffer as ArrayBuffer, maxFiles: 20_000, maxFileBytes: 100 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 });
  const common = commonArchiveRoot(entries.map((entry) => entry.path));
  const seen = new Set<string>();
  return entries.map(({ path: original, bytes }) => {
    const path = normalizeDeployPath(common ? original.slice(common.length + 1) : original);
    if (seen.has(path)) throw new Error(`Duplicate normalized path in ZIP: ${path}`);
    seen.add(path);
    const type = contentType(path.split(".").at(-1)?.toLowerCase());
    return { path, file: new Blob([new Uint8Array(bytes)], { type }), content_type: type };
  });
}

export async function unzipInWorker(file: Blob, signal?: AbortSignal, limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number } = { maxFiles: 20_000, maxFileBytes: 100 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024 }): Promise<SelectedFile[]> {
  const unpack = async () => {
    if (typeof Worker !== "undefined" && typeof URL !== "undefined") {
      const worker = new Worker(new URL("./zip.worker.ts", import.meta.url), { type: "module" });
      const abort = () => worker.terminate();
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const bytes = await file.arrayBuffer();
        if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
        return await new Promise<{ path: string; bytes: Uint8Array }[]>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<ZipWorkerResponse>) => "error" in data ? reject(new Error(data.error)) : resolve(data.files);
          worker.onerror = (event) => reject(new Error(event.message || "ZIP extraction failed."));
          worker.postMessage({ bytes, ...limits }, [bytes]);
        });
      } finally {
        signal?.removeEventListener("abort", abort);
        worker.terminate();
      }
    }
    // Non-browser helper/tests use the exact same central-directory extractor.
    return extractZip({ bytes: await file.arrayBuffer(), ...limits });
  };
  const entries = await unpack();
  const names = entries.map((entry) => entry.path);
  const common = commonArchiveRoot(names);
  const seen = new Set<string>();
  const files = entries.map(({ path: original, bytes }) => {
    const path = normalizeDeployPath(common ? original.slice(common.length + 1) : original);
    if (seen.has(path)) throw new Error(`Duplicate normalized path in ZIP: ${path}`);
    seen.add(path);
    const type = contentType(path.split(".").at(-1)?.toLowerCase());
    return { path, file: new Blob([new Uint8Array(bytes)], { type }), content_type: type };
  });
  if (!files.length) throw new Error("This ZIP contains no regular files.");
  return files;
}

export function commonArchiveRoot(names: string[]): string | undefined {
  const files = names.filter((name) => !name.endsWith("/"));
  if (files.length < 2) return undefined;
  const first = files[0]?.split("/")[0];
  return first && files.every((name) => name.split("/").length > 1 && name.split("/")[0] === first) ? first : undefined;
}

/** Real SHA-256 for every selected byte, followed by a deterministic canonical manifest hash. */
export async function prepareDeployment(
  input: SelectedFile[],
  kind: DeployKind,
  options: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number; signal?: AbortSignal; onProgress?: (progress: HashProgress) => void } ,
): Promise<PreparedInput> {
  if (!input.length) throw new Error("Choose a folder or ZIP containing at least one file.");
  if (input.length > options.maxFiles) throw new Error(`This site accepts at most ${options.maxFiles.toLocaleString()} files per deploy.`);
  const seen = new Set<string>();
  const files = input.map((item) => {
    const path = normalizeDeployPath(item.path);
    if (seen.has(path)) throw new Error(`Two selected files normalize to ${path}. Rename one before deploying.`);
    seen.add(path);
    if (item.file.size > options.maxFileBytes) throw new Error(`${path} is larger than the per-file limit.`);
    return { ...item, path };
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const total = files.reduce((sum, file) => sum + file.file.size, 0);
  if (total > options.maxTotalBytes) throw new Error("The selected build is larger than the total deploy limit.");
  const hashed: HashedFile[] = [];
  let bytesDone = 0;
  for (const [index, file] of files.entries()) {
    if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    options.onProgress?.({ phase: "hashing", done: index, total: files.length, bytes_done: bytesDone, bytes_total: total, current: file.path });
    const bytes = await file.file.arrayBuffer();
    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
    hashed.push({ path: file.path, sha256, size: file.file.size, content_type: file.content_type || file.file.type || null, blob: file.file });
    bytesDone += file.file.size;
  }
  options.onProgress?.({ phase: "hashing", done: files.length, total: files.length, bytes_done: total, bytes_total: total, current: "Ready" });
  const specs = hashed.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type }));
  const canonical = JSON.stringify(specs.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type: content_type ?? null })));
  const manifest_hash = hex(await crypto.subtle.digest("SHA-256", encoder.encode(canonical)));
  const warnings: string[] = [];
  if (!seen.has("/index.html")) warnings.push("No root index.html was found. Visitors to / may see your custom 404 or a not-found response.");
  const hidden_count = files.filter((f) => f.path.split("/").some((part) => part.startsWith("."))).length;
  if (hidden_count) warnings.push(`${hidden_count} hidden ${hidden_count === 1 ? "file is" : "files are"} included. Nothing was omitted because its name starts with a dot.`);
  return { kind, files: hashed, specs, manifest_hash, total_bytes: total, hidden_count, warnings };
}

/** Validate that a reselected folder/ZIP is exactly the session's immutable manifest. */
export function manifestsMatch(expected: FileSpec[], actual: FileSpec[]): boolean {
  const left = [...expected].sort((a, b) => a.path.localeCompare(b.path));
  const right = [...actual].sort((a, b) => a.path.localeCompare(b.path));
  return left.length === right.length && left.every((file, i) => file.path === right[i]?.path && file.sha256 === right[i]?.sha256 && file.size === right[i]?.size);
}

export function canonicalManifest(specs: FileSpec[]): string {
  return JSON.stringify({ version: 1, files: [...specs].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) });
}

export async function hashChunk(files: FileSpec[]): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(files.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type: content_type ?? null }))))));
}

function contentType(extension?: string): string {
  return ({ html: "text/html", htm: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", txt: "text/plain", xml: "application/xml", pdf: "application/pdf", woff: "font/woff", woff2: "font/woff2", wasm: "application/wasm" } as Record<string, string>)[extension ?? ""] ?? "application/octet-stream";
}
