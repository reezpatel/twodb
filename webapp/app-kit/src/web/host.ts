import { ApiError, rpc } from "@twodb/session";
import { HostError, type Host, type MethodsOf, type SpaceId } from "../lib/index.ts";
import { stream } from "./stream.ts";
import { fileCredentials } from "./files.ts";

const EVERY = 15_000;

/** Errors as the screens know them. */
async function known<T>(work: Promise<unknown>): Promise<T> {
  try {
    return (await work) as T;
  } catch (e) {
    throw e instanceof ApiError ? new HostError(e.code, e.message, e.data) : e;
  }
}
const storageProblem = () => new HostError("offline", "The file storage cannot be reached.");

/** The screens in a browser: calls with the cookie of the hub, and ticketed streams from our file edge or S3. */
export function webHost<M extends MethodsOf<M>, A extends string>(workspace: string, spaces: SpaceId[], areas: A[]): Host<M, A> {
  return {
    canWorkOffline: false,
    call: (method, params, space) => known(rpc(method as string, params, { workspace, spaces: space ? [space].flat() : spaces })),
    stream: (method, params, tell, stop, heard) => stream(method as string, params, { workspace, spaces }, tell as (piece: unknown) => void, stop, heard),
    onChange(tell: (areas: A[]) => void) {
      let last = Date.now();
      const look = () => {
        if (document.visibilityState !== "visible") return;
        last = Date.now();
        tell(areas);
      };
      const timer = setInterval(look, EVERY);
      // Coming back to the page, unless it was only for a moment.
      const back = () => document.visibilityState === "visible" && Date.now() - last > EVERY && look();
      document.addEventListener("visibilitychange", back);
      return () => {
        clearInterval(timer);
        document.removeEventListener("visibilitychange", back);
      };
    },
    server: location.origin,
    // Links to S3 always save the file and never show it, so this page stays.
    openFile(link) {
      const a = document.createElement("a");
      Object.assign(a, { href: link, rel: "noopener noreferrer", download: "" });
      a.click();
    },
    async readFile(link) {
      // Ticketed TwoDrive streams are authenticated at our own HTTP edge. Never send those
      // cookies to S3 or to another origin; the edge strips them before plugin dispatch.
      const reply = await fetch(link, { credentials: fileCredentials(link, location.origin), cache: "no-store", referrerPolicy: "no-referrer" }).catch(() => Promise.reject(storageProblem()));
      if (!reply.ok) throw new HostError("file.not_found", "The file could not be read.");
      return reply.blob();
    },
    sendFile: ({ url, headers }, file, progress, stop) =>
      new Promise((done, fail) => {
        // `fetch` cannot tell how much was sent.
        const x = new XMLHttpRequest();
        x.open("PUT", url);
        // The browser sets the length itself, and does not let anybody else do it.
        for (const [name, value] of headers) if (name.toLowerCase() !== "content-length") x.setRequestHeader(name, value);
        x.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
        x.onload = () => (x.status >= 200 && x.status < 300 ? done() : fail(new HostError("file.refused", `The file storage refused the file (${x.status}).`)));
        x.onerror = () => fail(storageProblem());
        x.onabort = () => fail(new HostError("cancelled", "Stopped."));
        stop?.addEventListener("abort", () => x.abort());
        if (stop?.aborted) return fail(new HostError("cancelled", "Stopped."));
        // Without a type: it was not signed. The server has saved it already.
        x.send(file.slice(0, file.size, ""));
      }),
    openPage(address, instead) {
      if (!/^https?:\/\//i.test(address)) return;
      if (instead) location.assign(address);
      else window.open(address, "_blank", "noopener,noreferrer");
    },
  };
}
