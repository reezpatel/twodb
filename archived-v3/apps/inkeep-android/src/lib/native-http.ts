import { invoke } from "@tauri-apps/api/core";

export interface NativeResponseHead {
  status: number;
  statusText: string;
  url: string;
  headers: [string, string][];
  rid: number;
}

/**
 * Tauri's Android IPC returns response chunks as ArrayBuffers. The plugin-http JS stream adapter
 * can expose those as byte values on Android WebView, corrupting larger JSON responses. Read the
 * framed chunks directly: the final 0/1 byte is framing, not response content.
 */
export async function readNativeJson(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; connectTimeout: number },
): Promise<{ status: number; statusText: string; url: string; headers: [string, string][]; text: string }> {
  const config = { method: init.method, url, headers: Object.entries(init.headers), body: init.body, connectTimeout: init.connectTimeout };
  const rid = await invoke<number>("plugin:http|fetch", new Uint8Array(init.body ? new TextEncoder().encode(init.body) : new Uint8Array()), {
    headers: { "client-config": encodeURIComponent(JSON.stringify(config)) },
  });
  const head = await invoke<NativeResponseHead>("plugin:http|fetch_send", { rid });
  const chunks: Uint8Array[] = [];
  try {
    if (init.method !== "HEAD" && ![101, 103, 204, 205, 304].includes(head.status)) {
      for (;;) {
        const raw = await invoke<ArrayBuffer>("plugin:http|fetch_read_body", { rid: head.rid });
        const chunk = new Uint8Array(raw);
        if (chunk.length === 0) throw new Error("Empty native HTTP body chunk");
        const terminator = chunk[chunk.length - 1];
        if (terminator !== 0 && terminator !== 1) throw new Error("Invalid native HTTP body framing");
        if (terminator === 0) chunks.push(chunk.subarray(0, chunk.length - 1));
        else break;
      }
    }
    return { status: head.status, statusText: head.statusText, url: head.url, headers: head.headers, text: decodeNativeChunks(chunks) };
  } finally {
    void invoke("plugin:http|fetch_cancel_body", { rid: head.rid }).catch(() => undefined);
  }
}

/** Decode framed native body chunks without changing any content bytes. */
export function decodeNativeChunks(chunks: Uint8Array[]): string {
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}
