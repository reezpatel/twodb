import { HostError, type SpaceId } from "@twodb/app-kit/lib";
import { ask } from "@twodb/app-kit/native";
import { nativeHost, type NativeHostOptions } from "@twodb/app-kit/native/host";
import { AREAS, type Area, type FileLink, type Host, type Methods } from "@twodb/twodrive-ui";
import { onlineChanges, onlineHost, type NativeTransport } from "./host.ts";

/** The production RPC returns a storage URL or a sealed native mounted-file ticket. */
async function nativeFileLink(home: string, method: string, params: unknown): Promise<FileLink> {
  return ask<FileLink>("call", { home, method, params, spaces: [] });
}

/** Real app-kit nativeHost plus the server-only TwoDrive transfer bridge. */
export function nativeTransport(home: string, options: NativeHostOptions): NativeTransport {
  const base = nativeHost<Methods, Area>(home, [], AREAS, options);
  return {
    base: {
      ...base,
      onChange: (tell) => onlineChanges(tell),
    },
    onChange: (tell) => onlineChanges(tell),
    saveAsset: async (home, method, params) => {
      const name = await ask<string>("twodrive_save", { home, method, params });
      options.onSaved(name);
      return name;
    },
    readAsset: async (home, url) => {
      if (!url.startsWith("twodrive-native:")) throw new HostError("file.native_unavailable", "This transfer is not available.");
      return ask<ArrayBuffer>("twodrive_read", { home, link: url });
    },
    sendAsset: async (home, link, file, progress, stop) => {
      const id = await ask<string>("twodrive_upload_start", { home, link, size: file.size, mime: file.type || "application/octet-stream" });
      const cancelled = () => { void ask<void>("twodrive_upload_cancel", { id }).catch(() => {}); };
      stop?.addEventListener("abort", cancelled, { once: true });
      try {
        const size = 256 * 1024;
        for (let offset = 0; offset < file.size; offset += size) {
          if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
          const bytes = new Uint8Array(await file.slice(offset, Math.min(file.size, offset + size)).arrayBuffer());
          const received = await ask<number>("twodrive_upload_chunk", bytes, { headers: { id } });
          progress(received / file.size);
        }
        await ask<void>("twodrive_upload_finish", { id });
      } catch (error) {
        cancelled();
        nativeProblem(error);
      } finally {
        stop?.removeEventListener("abort", cancelled);
      }
    },
  };
}

export function nativeTwoDriveHost(home: string, spaces: SpaceId[], options: NativeHostOptions): Host {
  return onlineHost(home, spaces, nativeTransport(home, options), nativeFileLink);
}

export function nativeProblem(error: unknown): never {
  throw error instanceof HostError ? error : new HostError("offline", "The transfer could not be completed.");
}
