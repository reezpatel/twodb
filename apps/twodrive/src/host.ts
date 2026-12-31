import { HostError, type Host as AnyHost, type SpaceId } from "@twodb/app-kit/lib";
import type { Area, FileLink, Host, Methods } from "@twodb/twodrive-ui";

/** Mirrors @twodb/twodrive-ui AREAS, asserted by the production app entrypoint. */
export const ALL_AREAS: Area[] = ["start", "nodes", "recent", "starred", "shared", "trash", "usage", "mounts", "operations"];

export interface NativeTransport {
  base: AnyHost<Methods, Area>;
  onChange: (tell: (areas: Area[]) => void) => () => void;
  readAsset: (home: string, url: string) => Promise<ArrayBuffer>;
  sendAsset: (home: string, link: string, file: Blob, progress: (part: number) => void, stop?: AbortSignal) => Promise<void>;
  saveAsset: (home: string, method: string, params: unknown) => Promise<string>;
}
export type ResolveFile = (home: string, method: string, params: unknown) => Promise<FileLink>;

/** Production host behavior, independently testable from the Tauri IPC transport. */
export function onlineHost(home: string, _spaces: SpaceId[], transport: NativeTransport, resolve: ResolveFile): Host {
  const { base, onChange, readAsset, sendAsset, saveAsset } = transport;
  return {
    ...base,
    canWorkOffline: false,
    call: ((method: keyof Methods, params: unknown) => {
      if (method === "twodrive.file.preview" || method === "twodrive.file.download") return resolve(home, method, params);
      return (base.call as (method: keyof Methods, params: unknown) => Promise<unknown>)(method, params);
    }) as Host["call"],
    onChange,
    async saveDownload(method, params) {
      const name = await saveAsset(home, method, params);
      return { node_id: "saved", url: "", name, size: 0, mime: "application/octet-stream", expires_at: 0 };
    },
    async readFile(link) {
      if (link.startsWith("/api/")) throw new HostError("file.native_unavailable", "Browser cookie transfers cannot be used as device transfers.");
      const bytes = new Uint8Array(await readAsset(home, link));
      return new Blob([bytes]);
    },
    async sendFile(link, file, progress, stop) {
      if (link.url.startsWith("/api/x/twodrive/mount-upload/")) {
        if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
        await sendAsset(home, link.url, file, progress, stop);
        progress(1);
        return;
      }
      if (!/^https:\/\//i.test(link.url)) throw new HostError("file.native_unavailable", "This transfer is not available.");
      if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
      // XHR supplies byte progress for S3. No offline file or operation is persisted.
      await new Promise<void>((done, fail) => {
        const request = new XMLHttpRequest();
        request.open("PUT", link.url);
        for (const [name, value] of link.headers) if (name.toLowerCase() !== "content-length") request.setRequestHeader(name, value);
        request.upload.onprogress = (event) => event.lengthComputable && event.total > 0 && progress(Math.min(1, event.loaded / event.total));
        request.onload = () => request.status >= 200 && request.status < 300 ? done() : fail(new HostError("file.refused", `The file storage refused the file (${request.status}).`));
        request.onerror = () => fail(new HostError("offline", "The file storage cannot be reached."));
        request.onabort = () => fail(new HostError("cancelled", "Stopped."));
        stop?.addEventListener("abort", () => request.abort(), { once: true });
        request.send(file.slice(0, file.size, ""));
      });
      progress(1);
    },
  };
}

/** Refresh remote data; do not use twodb-client table watchers for server-only TwoDrive. */
export function onlineChanges(tell: (areas: Area[]) => void): () => void {
  let last = Date.now();
  const look = () => {
    if (document.visibilityState !== "visible") return;
    last = Date.now();
    tell(ALL_AREAS);
  };
  const timer = setInterval(look, 15_000);
  const back = () => { if (document.visibilityState === "visible" && Date.now() - last > 15_000) look(); };
  document.addEventListener("visibilitychange", back);
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
}
