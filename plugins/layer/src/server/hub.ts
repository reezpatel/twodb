// Live fan-out. Every committed batch NOTIFYs `layer_board` with
// "<boardId>:<seq>"; this hub LISTENs (a dedicated `pg` client) and pushes new
// events to the sockets subscribed to that board. Ported from
// apps/layer/src/hub.ts: same protocol, subscribers and flush semantics.
import pg from "pg";
import { Context, Effect, Layer } from "effect";
import { actorKind, type ServerMsg } from "../shared/model.js";
import { LayerRepository, type RepositoryService } from "./repository.js";
import type { SqlClient } from "@effect/sql/SqlClient";
import { NOTIFY_CHANNEL } from "./repository.js";

export interface Subscriber {
  actor: string;
  clientId: string;
  /** Highest seq already delivered to this socket. */
  seq: number;
  send(msg: ServerMsg): void;
}

export interface HubService {
  subscribe(boardId: string, sub: Subscriber): () => void;
  /** Deliver anything newer than each subscriber's seq (also called directly after local writes). */
  flush(boardId: string): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export class LayerHub extends Context.Tag("@twodb/layer/Hub")<LayerHub, HubService>() {}

const warn = (...args: unknown[]) => console.warn("[layer]", ...args);

export const LayerHubLive = Layer.effect(
  LayerHub,
  Effect.gen(function* () {
    const repo: RepositoryService = yield* LayerRepository;
    const boards = new Map<string, Set<Subscriber>>();
    let client: pg.Client | null = null;
    let stopped = false;
    const flushing = new Map<string, Promise<void>>();

    const presence = (boardId: string) => {
      const subs = boards.get(boardId);
      if (!subs) return;
      const seen = new Map<string, "human" | "agent">();
      for (const s of subs) seen.set(s.actor, actorKind(s.actor));
      const msg: ServerMsg = { t: "presence", actors: [...seen].map(([actor, kind]) => ({ actor, kind })) };
      for (const s of subs) s.send(msg);
    };

    async function doFlush(boardId: string) {
      const subs = boards.get(boardId);
      if (!subs?.size) return;
      const min = Math.min(...[...subs].map((s) => s.seq));
      const events: readonly import("../shared/model.js").BoardEvent[] = await Effect.runPromise(
        repo.eventsSince(boardId, min),
      ).catch(() => [] as const);
      if (!events.length) return;
      for (const s of subs) {
        const fresh = events.filter((e) => e.seq > s.seq);
        if (!fresh.length) continue;
        s.seq = fresh[fresh.length - 1]!.seq;
        s.send({ t: "events", events: fresh });
      }
    }

    function flush(boardId: string): Promise<void> {
      // Serialise per board so overlapping notifications don't double-send.
      const prev = flushing.get(boardId) ?? Promise.resolve();
      const next = prev.then(() => doFlush(boardId)).catch((err) => warn("hub flush failed", err));
      flushing.set(boardId, next);
      void next.finally(() => {
        if (flushing.get(boardId) === next) flushing.delete(boardId);
      });
      return next;
    }

    async function connect(connectionString: string, schema: string) {
      if (stopped) return;
      const c = new pg.Client({ connectionString, options: `-c search_path=${schema}` });
      c.on("notification", (m) => {
        const boardId = m.payload?.split(":")[0];
        if (boardId && boards.has(boardId)) void flush(boardId);
      });
      const retry = () => {
        if (stopped || client !== c) return;
        client = null;
        setTimeout(() => void connect(connectionString, schema).catch(() => retry()), 1500);
      };
      c.on("error", (err) => {
        warn("hub listener error", err);
        retry();
      });
      c.on("end", retry);
      await c.connect();
      client = c;
      await c.query(`LISTEN ${NOTIFY_CHANNEL}`);
      // Anything missed while disconnected: catch every active board up.
      for (const id of boards.keys()) void flush(id);
    }

    return {
      subscribe(boardId, sub) {
        let set = boards.get(boardId);
        if (!set) boards.set(boardId, (set = new Set()));
        set.add(sub);
        presence(boardId);
        return () => {
          set!.delete(sub);
          if (!set!.size) boards.delete(boardId);
          else presence(boardId);
        };
      },
      flush,
      start: () => connect(hubConnectionString, hubSchema),
      stop: async () => {
        stopped = true;
        const c = client;
        client = null;
        await c?.end().catch(() => undefined);
      },
    } satisfies HubService;
  }),
);

let hubConnectionString = "postgres://twodb:twodb@localhost:5432/twodb";
let hubSchema = "layer";

/** The hub's dedicated LISTEN connection is configured from the bootstrap before the layer builds. */
export const configureHubListener = (connectionString: string, schema: string) => {
  hubConnectionString = connectionString;
  hubSchema = schema;
};

