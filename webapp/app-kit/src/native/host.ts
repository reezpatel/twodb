import { HostError, type Host, type MethodsOf, type SpaceId } from "../lib/index.ts";
import { ask, hear, saveData, writeFile } from "./bridge.ts";
import { kindOf } from "./kind.ts";

export interface NativeHostOptions {
  /** A file was saved for the user under this name. */
  onSaved: (name: string) => void;
  onProblem: (e: unknown) => void;
  /** Known by the already loaded home; used by durable printed links. */
  server?: string;
}

/**
 * The screens in an app: everything goes through its Rust side, which answers from the copy on this device or asks the server.
 * Links to files only work there, so the page itself reaches no address at all.
 */
export function nativeHost<M extends MethodsOf<M>, A extends string>(home: string, spaces: SpaceId[], areas: A[], { onSaved, onProblem, server }: NativeHostOptions): Host<M, A> {
  return {
    canWorkOffline: true,
    call: (method, params, space) => ask("call", { home, method, params, spaces: space ? [space].flat() : spaces }),
    stream: () => Promise.reject(new HostError("unsupported", "This does not work in the app yet.")),
    onChange: (tell) =>
      hear((e) => {
        if (e.is !== "changed" || e.home !== home) return;
        // A name, a member or a space is part of nearly everything.
        const some = e.areas.includes("workspace") ? areas : areas.filter((a) => e.areas.includes(a));
        if (some.length) tell(some);
      }),
    openFile: (link) => void ask<string>("save_file", { home, link }).then(onSaved, onProblem),
    async readFile(link) {
      const bytes = new Uint8Array(await ask<ArrayBuffer>("read_file", { home, link }));
      return new Blob([bytes], { type: kindOf(bytes) });
    },
    async sendFile({ url }, file, progress, stop) {
      if (stop?.aborted) throw new HostError("cancelled", "Stopped.");
      await writeFile(home, url, file);
      progress(1);
    },
    openPage: (address) => void ask("open_page", { address }).catch(onProblem),
    save: async (name, file) => {
      const saved = await saveData(home, name, file);
      onSaved(saved);
      return saved;
    },
    server,
    print: () => ask("print_page", { home }),
  };
}
