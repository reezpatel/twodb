import { HostError, type Host as AnyHost, type SpaceId, type UploadLink } from "@twodb/app-kit/lib";
import type { Area, Host, Methods } from "@twodb/membrain-ui";

/** Mirrors @twodb/membrain-ui AREAS, asserted by the production app entrypoint. */
export const ALL_AREAS: Area[] = ["start", "niris", "surfaces", "settings"];

/** Methods of Decode's private settings that Membrain invokes for Nora's skills and MCP servers. */
export const DECODE_OWN_METHODS = new Set([
  "decode.own.list",
  "decode.own.use_shared",
  "decode.own.save",
  "decode.own.delete",
  "decode.own.set_secret",
]);

export type StreamEvent =
  | { id: string; kind: "piece"; data: unknown }
  | { id: string; kind: "done" }
  | { id: string; kind: "error"; code: string; message: string; data?: unknown };

export interface NativeTransport {
  base: AnyHost<Methods, Area>;
  callOwn: (home: string, method: string, params: unknown, spaces: SpaceId[]) => Promise<unknown>;
  readAsset: (home: string, url: string) => Promise<ArrayBuffer>;
  startStream: (home: string, method: string, params: unknown, spaces: SpaceId[]) => Promise<string>;
  stopStream: (id: string) => Promise<void>;
  listenStream: (tell: (event: StreamEvent) => void) => Promise<() => void>;
}

/** Hub-only Membrain host over native IPC, independently testable from Tauri. */
export function onlineHost(home: string, spaces: SpaceId[], transport: NativeTransport): Host {
  const { base, callOwn, readAsset, startStream, stopStream, listenStream } = transport;
  return {
    ...base,
    canWorkOffline: false,
    call: ((method: keyof Methods, params: unknown, space?: SpaceId | SpaceId[]) => {
      const target = space ? [space].flat() : spaces;
      if (DECODE_OWN_METHODS.has(method as string)) {
        return callOwn(home, method as string, params, target);
      }
      return base.call(method, params as never, target);
    }) as Host["call"],
    stream: (async (method: keyof Methods, params: unknown, tell: (piece: unknown) => void, stop: AbortSignal, heard?: () => void) => {
      if (stop.aborted) throw new HostError("cancelled", "Stopped.");
      let streamId: string | undefined;
      let finish!: () => void;
      let fail!: (error: Error) => void;
      const done = new Promise<void>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      // Queue events that arrive before startStream resolves with its id.
      const buffered: StreamEvent[] = [];
      let settled = false;
      const handle = (event: StreamEvent) => {
        if (settled || event.id !== streamId) return;
        if (event.kind === "piece") {
          heard?.();
          tell(event.data);
        } else if (event.kind === "done") {
          settled = true;
          finish();
        } else {
          settled = true;
          fail(new HostError(event.code || "offline", event.message || "The stream ended.", event.data));
        }
      };
      const unlisten = await listenStream((event) => {
        if (!streamId) buffered.push(event);
        else handle(event);
      });
      const onAbort = () => {
        if (settled) return;
        settled = true;
        if (streamId) void stopStream(streamId).catch(() => {});
        fail(new HostError("cancelled", "Stopped."));
      };
      stop.addEventListener("abort", onAbort, { once: true });
      try {
        streamId = await startStream(home, method as string, params, spaces);
        heard?.();
        if (stop.aborted) {
          void stopStream(streamId).catch(() => {});
          throw new HostError("cancelled", "Stopped.");
        }
        for (const event of buffered) handle(event);
        buffered.length = 0;
        await done;
      } finally {
        stop.removeEventListener("abort", onAbort);
        unlisten();
      }
    }) as Host["stream"],
    async readFile(link) {
      if (!/^https:\/\//i.test(link) && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/)/i.test(link)) {
        throw new HostError("file.native_unavailable", "This image link is not allowed.");
      }
      const bytes = new Uint8Array(await readAsset(home, link));
      return new Blob([bytes]);
    },
    async sendFile(link: UploadLink, file: Blob, progress: (part: number) => void, stop?: AbortSignal) {
      if (!/^https:\/\//i.test(link.url) && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/)/i.test(link.url)) {
        throw new HostError("file.native_unavailable", "This upload link is not available.");
      }
      if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
      await new Promise<void>((done, fail) => {
        const request = new XMLHttpRequest();
        request.open("PUT", link.url);
        for (const [name, value] of link.headers) {
          if (name.toLowerCase() !== "content-length") request.setRequestHeader(name, value);
        }
        request.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) progress(Math.min(1, event.loaded / event.total));
        };
        request.onload = () =>
          request.status >= 200 && request.status < 300
            ? done()
            : fail(new HostError("file.refused", `The file storage refused the image (${request.status}).`));
        request.onerror = () => fail(new HostError("offline", "The file storage cannot be reached."));
        request.onabort = () => fail(new HostError("cancelled", "Stopped."));
        stop?.addEventListener("abort", () => request.abort(), { once: true });
        request.send(file.slice(0, file.size, ""));
      });
      progress(1);
    },
  };
}
