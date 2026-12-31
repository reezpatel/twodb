import { listen } from "@tauri-apps/api/event";
import type { SpaceId } from "@twodb/app-kit/lib";
import { ask } from "@twodb/app-kit/native";
import { nativeHost, type NativeHostOptions } from "@twodb/app-kit/native/host";
import { AREAS, type Area, type Host, type Methods } from "@twodb/membrain-ui";
import { onlineHost, type NativeTransport, type StreamEvent } from "./host.ts";

/** Real app-kit nativeHost plus Membrain's SSE stream and Decode-own settings bridge. */
export function nativeTransport(home: string, spaces: SpaceId[], options: NativeHostOptions): NativeTransport {
  const base = nativeHost<Methods, Area>(home, spaces, AREAS, options);
  return {
    base,
    callOwn: (home, method, params, spaces) => ask("membrain_call_own", { home, method, params, spaces }),
    readAsset: (home, url) => ask<ArrayBuffer>("read_asset", { home, url }),
    startStream: (home, method, params, spaces) => ask<string>("membrain_stream_start", { home, method, params, spaces }),
    stopStream: (id) => ask<void>("membrain_stream_stop", { id }),
    listenStream: (tell) => listen<StreamEvent>("membrain-stream", (event) => tell(event.payload)),
  };
}

export function nativeMembrainHost(home: string, spaces: SpaceId[], options: NativeHostOptions): Host {
  return onlineHost(home, spaces, nativeTransport(home, spaces, options));
}
