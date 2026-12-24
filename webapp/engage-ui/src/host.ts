import type { Id } from "./api/client.ts";
import type { Methods as Engage } from "./api/engage.ts";
import type { Methods as Kernel } from "./api/kernel.ts";

/** What the screens use of the server itself, besides Engage. */
type Needed = "kernel.me" | "kernel.members" | "kernel.file.upload_link" | "kernel.file.finish" | "kernel.file.download_link";
export type Methods = Engage & Pick<Kernel, Needed>;
export type SpaceId = Id<"Space">;

/** What may have changed. */
export type Area = "mail" | "calendar" | "contacts" | "sms" | "settings";
export const AREAS: Area[] = ["mail", "calendar", "contacts", "sms", "settings"];

/** Where to send a file, as `kernel.file.upload_link` gives it. */
export type UploadLink = Methods["kernel.file.upload_link"]["result"];

/** Everything the screens need from the program around them: the website, or the Mac app. */
export interface Host {
  /**
   * A method, in the selected workspace and spaces. `space` is for the few that add something to one space.
   * It fails with a `HostError`.
   */
  call<K extends keyof Methods>(method: K, params: Methods[K]["params"], space?: SpaceId): Promise<Methods[K]["result"]>;
  /** Calls back when something may have changed. */
  onChange(tell: (areas: Area[]) => void): () => void;
  /** Saves the file behind a link, or opens it in another program. */
  openFile(link: string): void;
  /** The bytes behind a link, to show a picture or a PDF. */
  readFile(link: string): Promise<Blob>;
  /** Sends a file. `progress` is told how much is done, from 0 to 1. */
  sendFile(to: UploadLink, file: Blob, progress: (part: number) => void, stop?: AbortSignal): Promise<void>;
  /** Opens a page outside of Engage. `instead` of this one, if it comes back here, such as the sign-in at Google. */
  openPage(address: string, instead?: boolean): void;
  /** Asks to open `mailto:` links with Engage. Missing if that is not possible, or set by the program itself. */
  handleMailto?(): void;
  canWorkOffline: boolean;
}

export class HostError extends Error {
  /** Never changes, e.g. `engage.draft_changed`. `offline` if the server cannot be reached. */
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export const codeOf = (e: unknown) => (e instanceof HostError ? e.code : undefined);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
