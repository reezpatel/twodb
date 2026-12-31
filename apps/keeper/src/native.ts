import { HostError, type SpaceId } from "@twodb/app-kit/lib";
import { ask, hear } from "@twodb/app-kit/native";
import { nativeHost, type NativeHostOptions } from "@twodb/app-kit/native/host";
import { keeperAreas } from "./areas.ts";
import type { Area, Host, Methods, PinAttachmentRow } from "@twodb/keeper-ui";

type Attachment = Methods["keeper.pin.attachment.add"]["params"];
type FileCall = (home: string, method: string, params: unknown, file: Blob) => Promise<unknown>;

/** Bytes cross the native boundary raw, not as a large JSON array or base64 string. */
async function sendFileCall(home: string, method: string, params: unknown, file: Blob): Promise<unknown> {
  return ask("call_file", new Uint8Array(await file.arrayBuffer()), {
    headers: {
      home: encodeURIComponent(home),
      method: encodeURIComponent(method),
      params: encodeURIComponent(JSON.stringify(params)),
    },
  });
}

/**
 * The same production Keeper UI, backed by the encrypted native workspace.
 * Web upload is two steps; native attachment creation is deferred until its bytes arrive,
 * so the Rust client can make the row and encrypted file one transaction.
 */
export function keeperHost(home: string, spaces: SpaceId[], options: NativeHostOptions, send: FileCall = sendFileCall): Host {
  const base = nativeHost<Methods, Area>(home, spaces, keeperAreas(), options);
  const waiting = new Map<string, Attachment>();
  const call = (method: keyof Methods, params: unknown, space?: SpaceId | SpaceId[]): Promise<unknown> => {
    if (method === "keeper.pin.attachment.add") {
      const attachment = params as Attachment;
      waiting.set(attachment.attachment.file, attachment);
      // No row has been created. sendFile completes this operation atomically below.
      return Promise.resolve(undefined as never);
    }
    return (base.call as (method: keyof Methods, params: unknown, space?: SpaceId | SpaceId[]) => Promise<unknown>)(method, params, space);
  };
  return {
    ...base,
    call: call as Host["call"],
    async readFile(link) {
      if (!/^https:\/\//i.test(link)) return base.readFile(link);
      return new Blob([new Uint8Array(await ask<ArrayBuffer>("read_asset", { home, url: link }))]);
    },
    onChange(tell) {
      return hear((e) => {
        if (e.is !== "changed" || e.home !== home || e.areas.length === 0) return;
        tell(keeperAreas());
      });
    },
    async sendFile(to, file, progress, stop) {
      if (!to.url.startsWith("new:")) return base.sendFile(to, file, progress, stop);
      let id: string;
      try {
        id = (JSON.parse(decodeURIComponent(to.url.slice(4))) as { file: string }).file;
      } catch {
        throw new HostError("file.invalid", "This attachment link is not valid.");
      }
      const attachment = waiting.get(id);
      if (!attachment) throw new HostError("file.not_saved", "The attachment is no longer being added.");
      waiting.delete(id);
      if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
      await send(home, "keeper.pin.attachment.add", attachment, file);
      if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
      progress(1);
    },
  };
}

/** A pin attachment's only local lookup key is its attachment id. */
export function attachmentParams(attachment: PinAttachmentRow) {
  return { table: "keeper__pin_attachment", key: [attachment.id], file: attachment.file, name: attachment.name, image: null };
}
