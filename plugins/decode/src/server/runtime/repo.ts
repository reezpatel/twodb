import { Effect } from "effect";
import type { DecodeRepositoryService } from "../repository.js";

type Promisified<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => Effect.Effect<infer R, any, any> ? (...args: A) => Promise<R> : T[K];
};

/** Promise view of the Effect repository: the agent loop is a promise-based streaming state machine. */
export type PromiseRepo = Promisified<DecodeRepositoryService>;

/** Rejects with the typed failure itself (a HostError keeps its code/message), never Effect's FiberFailure wrapper. */
export const runEffect = async <A>(effect: Effect.Effect<A, unknown, never>): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect);
  if (exit._tag === "Success") return exit.value;
  const failure = exit.cause._tag === "Fail" ? exit.cause.error : undefined;
  if (failure instanceof Error) throw failure;
  throw new Error(failure && typeof failure === "object" && "message" in failure ? String((failure as { message: unknown }).message) : "effect failed");
};

export function promiseRepo(repo: DecodeRepositoryService): PromiseRepo {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(repo)) {
    out[key] =
      typeof value === "function" ? (...args: unknown[]) => runEffect((value as (...a: unknown[]) => Effect.Effect<unknown, unknown, never>)(...args)) : value;
  }
  return out as PromiseRepo;
}
