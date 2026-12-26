import type { TransferLink } from "../api/twodrive.ts";

export interface TransferProgress { loaded: number; total: number }

/**
 * Sends bytes to a server-issued single-purpose S3 URL or mount ticket. The UI
 * only receives progress; no URL, credential, or response body is retained.
 */
export function sendTransfer(link: TransferLink, file: Blob, progress: (part: number) => void, stop: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      stop.removeEventListener("abort", abort);
      if (error) reject(error); else resolve();
    };
    const abort = () => request.abort();
    request.open("PUT", link.url);
    for (const [name, value] of link.headers) {
      if (name.toLowerCase() !== "content-length") request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) progress(Math.min(1, event.loaded / event.total));
    };
    request.onload = () => request.status >= 200 && request.status < 300
      ? finish()
      : finish(new Error(`The file storage refused this transfer (${request.status}).`));
    request.onerror = () => finish(new Error("The file storage could not be reached. Retry this file."));
    request.onabort = () => finish(new DOMException("Upload cancelled.", "AbortError"));
    stop.addEventListener("abort", abort, { once: true });
    if (stop.aborted) return abort();
    // Do not add a Content-Type header that was not signed by the server.
    request.send(file.slice(0, file.size, ""));
  });
}
