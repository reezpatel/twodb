import type { Host as AnyHost, Id, Shared } from "@twodb/app-kit/lib";
import type { Methods as Decode } from "./api/decode.ts";

export type WorkerId = Id<"WorkerRow">;
/** What the screens use of the hub: the shared settings, workers and folders. */
export type HubMethods = Decode & Shared;
export type Area = "shared" | "memory";
export type HubHost = AnyHost<HubMethods, Area>;

/** An open connection to a worker, on which it already knows who we are. */
export interface Line {
  send(text: string): void;
  close(): void;
  onMessage(tell: (text: string) => void): void;
  /** Also if it was closed before. */
  onClose(tell: () => void): void;
}
export interface WorkerPlace {
  id: string;
  name: string;
  /** `false`: nothing on it can start a program. */
  commands: boolean;
}

export interface Push {
  /** `undefined` if it is not possible here, `refused` if the user has forbidden it to the browser. */
  state(): Promise<PushState | undefined>;
  /** Asks the user. */
  ask(): Promise<PushState>;
  stop(): Promise<PushState>;
}
export type PushState = "on" | "off" | "refused";

/** What Decode needs from the program around it: a website, or the app for Mac or Android. */
export interface DecodeHost {
  /** Without it, nobody is signed in to TwoDB: only the worker of this machine is there. */
  hub?: HubHost;
  /** The workers that are not in the list of the hub, such as that of this machine. */
  own: readonly WorkerPlace[];
  /** Whether workers from the list of the hub can be reached from here. */
  reaches(worker: WorkerPlace & { address: string | null }): boolean;
  /**
   * Fails with a `HostError`, `offline` if it cannot be reached. `asked`: the user wants it now. Otherwise it is one of many tries, which
   * must not bother them again and again.
   */
  connect(worker: string, stop: AbortSignal, asked: boolean): Promise<Line>;
  openPage(address: string): void;
  /** Starts the editor (code-server) on this worker and gives an address for it, which is of another origin than the screens. */
  openEditor?(worker: string, folder: string): Promise<string>;
  /** Tells the user, if the program can do that and may. `open` is called when it is clicked. */
  notify?(title: string, text: string, open: () => void): void;
  /** Notifications while Decode is closed. Missing if the program around has none. */
  push?: Push;
  /** Somebody clicked on such a notification while this is open: `go` to the page. Gives back what ends it. */
  onOpen?(go: (path: string) => void): () => void;
  /** The number beside the name or icon of the app. */
  badge?(count: number): void;
  /** What the window is called. */
  title?(page: string, count: number): void;
  /** Of the server, for the command that signs in a worker. */
  server?: string;
  /** Name of this device, to show who answered. */
  device: string;
}
