import { useQueryClient } from "@tanstack/react-query";
import { newId, type Id } from "@twodb/app-kit";
import { useState } from "react";
import type { Host } from "../host.ts";
import { useCord, useRun } from "./context.tsx";

/** At most 640 pixels, cut to a square: it is only shown small. */
async function smaller(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file).catch(() => Promise.reject(new Error("This is not a picture that can be shown.")));
  const side = Math.min(picture.width, picture.height);
  const size = Math.min(640, side);
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const c = canvas.getContext("2d")!;
  // Transparent parts would become black.
  c.fillStyle = "#fff";
  c.fillRect(0, 0, size, size);
  c.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, size, size);
  picture.close();
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/jpeg", 0.88));
}
async function send(host: Host, at: { table: string; key: string }, save: (file: Id<"File"> | null) => Promise<unknown>, picture: File) {
  const data = await smaller(picture);
  const file = newId<"File">();
  // The row has to know the file first.
  await save(file);
  const place = { table: at.table, key: [at.key], file };
  const link = await host.call("kernel.file.upload_link", { ...place, size: data.size, kind: "image/jpeg" });
  await host.sendFile(link, data, () => {});
  await host.call("kernel.file.finish", place);
  return file;
}
/** Changes the picture of a person or group. */
export function useSavePicture(at: { table: string; key: string }, save: (file: Id<"File"> | null) => Promise<unknown>, after: () => Promise<unknown>) {
  const { host } = useCord();
  const client = useQueryClient();
  const run = useRun();
  const [busy, setBusy] = useState(false);
  const work = (what: () => Promise<unknown>) => {
    setBusy(true);
    run(() => what().finally(() => (setBusy(false), after())));
  };
  return {
    busy,
    set: (file: File) =>
      work(async () => {
        const id = await send(host, at, save, file);
        // It was asked for before it was there.
        await client.invalidateQueries({ queryKey: ["file", id] });
      }),
    remove: () => work(() => save(null)),
  };
}
