import type { Id } from "../api/client.ts";
import type { Methods as Kernel } from "../api/kernel.ts";

/** What the methods of a contract look like in its generated file. */
export type MethodsOf<M> = { [K in keyof M]: { params: unknown; result?: unknown; piece?: unknown } };
/** What screens may use of the server itself, besides their own plugin. */
export type Shared = Pick<Kernel, "kernel.me" | "kernel.members" | "kernel.file.upload_link" | "kernel.file.finish" | "kernel.file.download_link">;
export type SpaceId = Id<"Space">;
export type Me = Shared["kernel.me"]["result"];
export type Member = Shared["kernel.members"]["result"][number];
export interface Space {
  id: SpaceId;
  name: string;
}
/** Where to send a file, as `kernel.file.upload_link` gives it. */
export type UploadLink = Shared["kernel.file.upload_link"]["result"];

/**
 * Everything the screens of an app need from the program around them: a website, or an app for Mac or Android. `M` are the
 * methods, `A` the parts of the app of which it says that something may have changed.
 */
export interface Host<M extends MethodsOf<M>, A extends string> {
  /**
   * A method, in the selected workspace and spaces. `space` is for the few that are about others than the selected ones.
   * It fails with a `HostError`.
   */
  call<K extends keyof M>(method: K, params: M[K]["params"], space?: SpaceId | SpaceId[]): Promise<M[K]["result"]>;
  /**
   * A method that gives one piece after another. It is over when the server ends it, and fails with a `HostError`, `cancelled`
   * after `stop`. `heard` is also told about signs of life in between.
   */
  stream<K extends keyof M>(method: K, params: M[K]["params"], tell: (piece: M[K]["piece"]) => void, stop: AbortSignal, heard?: () => void): Promise<void>;
  /** Calls back when something may have changed. */
  onChange(tell: (areas: A[]) => void): () => void;
  /** Saves the file behind a link, or opens it in another program. */
  openFile(link: string): void;
  /** The bytes behind a link, to show a picture or a PDF. */
  readFile(link: string): Promise<Blob>;
  /** Sends a file. `progress` is told how much is done, from 0 to 1. */
  sendFile(to: UploadLink, file: Blob, progress: (part: number) => void, stop?: AbortSignal): Promise<void>;
  /** Opens a page outside of the app. `instead` of this one, if it comes back here, such as the sign-in at Google. */
  openPage(address: string, instead?: boolean): void;
  /** Saves a generated file locally, without a network; the browser can use a download instead. */
  save?: (name: string, file: Blob) => Promise<string>;
  /** Native print service; omitted in browsers, which use window.print. */
  print?: () => Promise<void>;
  /** The home's server address, for durable printed links in an isolated native app. */
  server?: string;
  /** The hub's server address is its current browser origin. */
  canWorkOffline: boolean;
}

export class HostError extends Error {
  /** Never changes, e.g. `engage.draft_changed`. `offline` if the server cannot be reached. */
  readonly code: string;
  /** More about it, such as where a mistake is. */
  readonly data?: unknown;
  constructor(code: string, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
export const codeOf = (e: unknown) => (e instanceof HostError ? e.code : undefined);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
