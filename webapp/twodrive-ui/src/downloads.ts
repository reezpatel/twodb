import type { Host, Methods } from "./host.ts";

export type DownloadMethod = "twodrive.file.download" | "twodrive.archive.download";

/** Native hosts return an empty URL after saving through their platform dialog. */
export async function openDownload<M extends DownloadMethod>(host: Host, method: M, params: Methods[M]["params"]) {
  const link = host.saveDownload ? await host.saveDownload(method, params) : await host.call(method, params);
  if (link.url) host.openFile(link.url);
}
