/// <reference lib="webworker" />
import { unzipSync, type UnzipFileInfo } from "fflate";

export interface ZipWorkerRequest {
  bytes: ArrayBuffer;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}
export type ZipWorkerResponse =
  | { files: { path: string; bytes: Uint8Array }[] }
  | { error: string };

/** Runs only in a browser Worker. It returns a clean end-of-archive or nothing. */
export function extractZip(request: ZipWorkerRequest): { path: string; bytes: Uint8Array }[] {
  const entries = unzipSync(new Uint8Array(request.bytes), {
    filter(file: UnzipFileInfo) {
      if (file.compression !== 0 && file.compression !== 8) throw new Error(`Unsupported ZIP compression method ${file.compression} for ${file.name}.`);
      // Unix mode: reject symlink, socket, device and every other non-regular type.
      const fileType = (file.attrs >>> 28) & 0xf;
      if (fileType !== 0 && fileType !== 4 && fileType !== 8) throw new Error(`ZIP entry is not a regular file: ${file.name}`);
      if (file.originalSize > request.maxFileBytes) throw new Error(`ZIP entry exceeds the per-file limit: ${file.name}`);
      return !file.name.endsWith("/");
    },
  });
  const names = Object.keys(entries);
  if (names.length > request.maxFiles) throw new Error(`This ZIP exceeds the ${request.maxFiles.toLocaleString()}-file limit.`);
  let total = 0;
  for (const bytes of Object.values(entries)) {
    total += bytes.byteLength;
    if (bytes.byteLength > request.maxFileBytes) throw new Error("A ZIP entry expanded beyond the per-file limit.");
    if (total > request.maxTotalBytes) throw new Error("This ZIP expanded beyond the total deployment limit.");
  }
  return Object.entries(entries).map(([path, bytes]) => ({ path, bytes }));
}

const workerScope = typeof self !== "undefined" && !("document" in self) ? self as unknown as DedicatedWorkerGlobalScope : undefined;
if (workerScope) {
  workerScope.onmessage = ({ data }: MessageEvent<ZipWorkerRequest>) => {
    try {
      const files = extractZip(data);
      workerScope.postMessage({ files } satisfies ZipWorkerResponse, { transfer: files.map((file) => file.bytes.buffer as ArrayBuffer) });
    } catch (error) {
      workerScope.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies ZipWorkerResponse);
    }
  };
}
