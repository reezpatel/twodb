import { Cause, Effect, Exit } from "effect";
import { CurrentInvocation, type PluginClientService } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";

/** Source of the invocation every host call runs under: a browser RPC's own, or a freshly minted background one. */
export type InvocationSource = () => PluginInvocation;
export type Bridge = (target: string, method: string, payload?: unknown) => Promise<unknown>;

/** Run an invocation-bound effect, rejecting with the typed failure (HostError keeps code + message). */
export async function runWith<A>(effect: Effect.Effect<A, unknown, CurrentInvocation>, source: InvocationSource): Promise<A> {
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provideService(CurrentInvocation, source())) as Effect.Effect<A, unknown, never>);
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.squash(exit.cause);
  throw error instanceof Error ? error : new Error(String((error as { message?: unknown })?.message ?? error));
}

export const makeBridge =
  (client: PluginClientService, source: InvocationSource): Bridge =>
  async (target, method, payload = {}) => {
    try {
      return await runWith(client.bridge(target, method, payload), source);
    } catch (error) {
      // Preserve the typed failure for retry classification, while making the
      // downstream operation visible in the user-facing agent error.
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes(`${target}.${method}`)) {
        if (error && typeof error === "object" && "message" in error) (error as { message: string }).message = `${target}.${method}: ${message}`;
        else throw new Error(`${target}.${method}: ${message}`);
      }
      throw error;
    }
  };

/** Prefix-scoped blob storage (decode's plugin object storage) for attachments. */
export interface BlobStore {
  get(key: string): Promise<Buffer>;
  put(key: string, data: Uint8Array, contentType?: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export const makeBlobStore = (client: PluginClientService, source: InvocationSource): BlobStore => ({
  get: async (key) => Buffer.from((await runWith(client.storage.get(key), source)).content),
  put: async (key, data, contentType) => {
    await runWith(client.storage.put(key, data, contentType), source);
  },
  delete: (key) => runWith(client.storage.delete(key), source),
});

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal!.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
