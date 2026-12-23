import { Effect } from "effect";
import { PluginDatabase, type PluginDatabase as Sql } from "@twodb/plugin-sdk/server";
import { issuePluginInvocation, type PluginBootstrap } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import * as repo from "./repository.js";
import { createExecutor, type Executor } from "./executor.js";
import { triggerTick } from "./triggers.js";

/**
 * Single process-wide engine: one executor instance, one trigger loop, one worker loop.
 * Handlers and HTTP both resolve the SAME instance (a Module singleton — the plugin runs one process).
 */

export interface EngineService {
  executor: Executor;
  tick: () => Promise<void>;
  recover: () => Promise<void>;
  stop: () => void;
}

let service: EngineService | null = null;

export function getEngine(): EngineService {
  if (!service) throw new Error("Kinetic engine not started");
  return service;
}

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect) as Promise<A>;

export async function startEngine(sql: Sql, bootstrap: PluginBootstrap): Promise<EngineService> {
  const invocationFor = (workspaceId: string): PluginInvocation => issuePluginInvocation(bootstrap, { workspaceId, deadlineMs: 60 * 60_000 });
  const executor = createExecutor({ sql, invocationFor });

  // Worker loop: queued executions → start; queued node executions → execute. Bounded fan-out per tick.
  const inFlightNodes = new Set<string>();
  const queuedStarts = new Set<string>();
  let stopped = false;
  const maxConcurrent = 8;
  let inFlight = 0;

  const pull = async () => {
    if (stopped || inFlight >= maxConcurrent) return;
    try {
      const starts = (await run(sql`select id from execution where status = 'queued' order by created_at limit 4`)) as Array<{ id: string }>;
      for (const row of starts) {
        if (queuedStarts.has(row.id)) continue;
        queuedStarts.add(row.id);
        inFlight++;
        void (async () => {
          try {
            await executor.start(row.id);
          } catch (e) {
            console.warn(`[kinetic] start ${row.id} failed:`, (e as Error).message);
            await run(repo.engine.finishExecution(sql, row.id, "failed", null, JSON.stringify({ message: (e as Error).message }))).catch(() => undefined);
          } finally {
            queuedStarts.delete(row.id);
            inFlight--;
          }
        })();
      }
      const nodes = (await run(sql`select id from node_execution where status = 'queued' order by created_at limit ${maxConcurrent}`)) as Array<{ id: string }>;
      for (const node of nodes) {
        if (inFlightNodes.has(node.id) || inFlight >= maxConcurrent) continue;
        inFlightNodes.add(node.id);
        inFlight++;
        void (async () => {
          try {
            await executor.node(node.id);
          } catch (e) {
            console.warn(`[kinetic] node ${node.id} failed:`, (e as Error).message);
          } finally {
            inFlightNodes.delete(node.id);
            inFlight--;
          }
        })();
      }
    } catch {
      /* transient DB error — next tick retries */
    }
  };

  // Sweeper: requeue nodes stuck 'running' (interrupted by a restart) and fail executions stuck beyond their bounds.
  const sweep = async () => {
    try {
      await run(
        sql`update node_execution set status = 'queued', error_json = null, finished_at = null where status = 'running' and started_at < now() - interval '30 minutes'`,
      );
      await run(
        sql`update execution set status = 'failed', error_json = '{"message":"interrupted by restart"}', finished_at = now() where status = 'running' and started_at < now() - interval '6 hours'`,
      );
    } catch {
      /* next sweep retries */
    }
  };

  const workerTimer = setInterval(() => void pull(), 500);
  workerTimer.unref?.();
  const sweepTimer = setInterval(() => void sweep(), 60_000);
  sweepTimer.unref?.();

  const tick = async () => {
    try {
      await triggerTick(sql, executor, invocationFor);
    } catch (e) {
      console.warn("[kinetic] trigger tick failed:", (e as Error).message);
    }
  };
  const triggerTimer = setInterval(() => void tick(), 2000);
  triggerTimer.unref?.();

  const recover = async () => {
    await sweep();
    await tick();
    await pull();
  };
  void recover();

  service = {
    executor,
    tick,
    recover,
    stop: () => {
      stopped = true;
      clearInterval(workerTimer);
      clearInterval(sweepTimer);
      clearInterval(triggerTimer);
    },
  };
  return service;
}
