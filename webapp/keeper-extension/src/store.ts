import type { KeeperState } from "./state";
import { STATE_KEY } from "./state";

export interface StateStore {
  read(): Promise<KeeperState | null>;
  /** Compare-and-swap prevents an old UI/worker write from erasing a newer one. */
  write(state: KeeperState, expectedRevision: number): Promise<void>;
  transaction<T>(mutate: (state: KeeperState) => T | Promise<T>): Promise<{ state: KeeperState; value: T }>;
  clear(): Promise<void>;
}

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export class ChromeStateStore implements StateStore {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly area: StorageArea) {}

  read(): Promise<KeeperState | null> {
    return this.area.get(STATE_KEY).then((items) => {
      const value = items[STATE_KEY];
      return value ? parseState(value) : null;
    });
  }

  async write(state: KeeperState, expectedRevision: number): Promise<void> {
    const current = await this.read();
    if ((current?.revision ?? 0) !== expectedRevision) throw new Error("keeper.state_conflict");
    await this.area.set({ [STATE_KEY]: state });
  }

  transaction<T>(mutate: (state: KeeperState) => T | Promise<T>): Promise<{ state: KeeperState; value: T }> {
    const run = this.queue.then(async () => {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const state = await this.read();
        if (!state) throw new Error("keeper.not_initialized");
        const original = state.revision;
        const draft = clone(state);
        const value = await mutate(draft);
        draft.revision = original + 1;
        try {
          await this.write(draft, original);
          return { state: draft, value };
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "keeper.state_conflict") throw error;
        }
      }
      throw new Error("keeper.state_conflict");
    });
    this.queue = run.catch(() => {});
    return run;
  }

  clear(): Promise<void> { return this.area.remove(STATE_KEY); }
}

export function parseState(value: unknown): KeeperState {
  if (!value || typeof value !== "object") throw new Error("keeper.invalid_state");
  const state = value as KeeperState;
  if (state.version !== 1 || typeof state.installation_id !== "string" || !state.diagnostics || !Array.isArray(state.outbox) || !Array.isArray(state.applies)) {
    throw new Error("keeper.invalid_state");
  }
  // Never log or stringify a corrupt state here: it can contain private credentials and URLs.
  return clone(state);
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryStateStore implements StateStore {
  private state: KeeperState | null = null;
  failWrites = false;
  async read(): Promise<KeeperState | null> { return this.state ? clone(this.state) : null; }
  async write(state: KeeperState, expectedRevision: number): Promise<void> {
    if (this.failWrites) throw new Error("storage unavailable");
    if ((this.state?.revision ?? 0) !== expectedRevision) throw new Error("keeper.state_conflict");
    this.state = clone(state);
  }
  async transaction<T>(mutate: (state: KeeperState) => T | Promise<T>): Promise<{ state: KeeperState; value: T }> {
    const current = await this.read();
    if (!current) throw new Error("keeper.not_initialized");
    const value = await mutate(current);
    current.revision += 1;
    await this.write(current, current.revision - 1);
    return { state: current, value };
  }
  async clear(): Promise<void> { this.state = null; }
  async initialize(state: KeeperState): Promise<void> { await this.write(state, 0); }
}
