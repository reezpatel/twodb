import * as fs from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import type { ConsoleDatabase } from "../db/schema.js";
import type { PluginProcesses } from "../runtime/processes.js";
import { AlreadyInstalledError } from "./service.js";

export const DEFAULT_WATCH_IGNORES = new Set(["node_modules", ".git", ".turbo", ".cache", "coverage", ".twodb", "tmp", "temp"]);
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface WatchTarget {
  id: string;
  source: string;
  trust: "internal" | "external";
  hasBuild: boolean;
  dirty: boolean;
  running: boolean;
  timer?: NodeJS.Timeout;
  watcher?: FSWatcher;
}

/** Local-development source watcher. Always stages and health-checks a new release;
 * it never mutates the active immutable artifact. No-op releases are ignored. */
export class LocalPluginWatcher {
  private readonly targets = new Map<string, WatchTarget>();
  private readonly operations = new Set<Promise<void>>();
  private refresh?: NodeJS.Timeout;
  private closed = false;
  private child: ChildProcess | undefined;

  constructor(
    private readonly db: ConsoleDatabase,
    private readonly processes: PluginProcesses,
    private readonly options: { debounceMs: number; quietMs: number },
    private readonly log: (line: string) => void = console.log,
  ) {}

  async start() {
    this.closed = false;
    await this.refreshTargets();
    this.refresh = setInterval(() => void this.refreshTargets(), 10_000);
    this.refresh.unref();
  }

  private async refreshTargets() {
    if (this.closed) return;
    const rows = await this.db.selectFrom("installed_plugin").select(["id", "source", "trust", "desired_state", "status"]).execute();
    for (const row of rows) {
      if (row.desired_state === "stopped" || row.status === "uninstalled" || /^(?:npm:|github:|https?:)/.test(row.source) || this.targets.has(row.id)) continue;
      const source = await fs.realpath(row.source).catch(() => undefined);
      if (!source || !path.isAbsolute(source)) continue;
      const manifest = JSON.parse(await fs.readFile(path.join(source, "package.json"), "utf8").catch(() => "{}"));
      const hasBuild = typeof manifest.scripts?.build === "string";
      const target: WatchTarget = { id: row.id, source, trust: row.trust, hasBuild, dirty: false, running: false };
      const ignored = new Set(DEFAULT_WATCH_IGNORES);
      if (hasBuild) ignored.add("dist");
      try {
        target.watcher = watch(source, { recursive: true }, (_event, filename) => {
          const relative = filename?.toString() ?? "";
          const parts = relative.split(/[\\/]/).filter(Boolean);
          if (parts.some((part) => ignored.has(part)) || /(?:\.log|\.tmp|~)$/.test(relative) || /(?:^|[\\/])_tmp_\d+_[a-f0-9]+$/.test(relative)) return;
          this.schedule(target);
        });
        target.watcher.on("error", (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT" && (error.message.includes(`${path.sep}dist${path.sep}`) || error.message.includes("dist/.css"))) return;
          this.log(`[plugin-watch] ${row.id}: watcher error: ${error.message}`);
        });
        this.targets.set(row.id, target);
        this.log(`[plugin-watch] watching ${row.id} at ${source}${hasBuild ? " (build + reinstall)" : " (reinstall)"}`);
      } catch (error) {
        this.log(`[plugin-watch] ${row.id}: unable to watch: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const [id, target] of this.targets) {
      if (rows.some((row) => row.id === id && row.source === target.source && row.desired_state !== "stopped")) continue;
      clearTimeout(target.timer);
      target.watcher?.close();
      this.targets.delete(id);
    }
  }

  private schedule(target: WatchTarget) {
    if (this.closed) return;
    target.dirty = true;
    clearTimeout(target.timer);
    target.timer = setTimeout(() => void this.flush(target), this.options.debounceMs);
    target.timer.unref();
  }

  private async flush(target: WatchTarget) {
    if (this.closed || !target.dirty) return;
    if (target.running) {
      clearTimeout(target.timer);
      target.timer = undefined;
      return; // finally() schedules the next cycle after the current build/install settles.
    }
    target.running = true; // Synchronous guard: coalesce events arriving during build/install.
    const operation = this.flushOperation(target);
    this.operations.add(operation);
    try {
      await operation;
    } finally {
      this.operations.delete(operation);
    }
  }

  private async flushOperation(target: WatchTarget) {
    try {
      // Editors and build tools often emit a second batch after the first quiet
      // period. A short quiet window avoids staging partially-written output.
      while (target.dirty && !this.closed) {
        target.dirty = false;
        await delay(this.options.quietMs);
      }
      if (this.closed) return;
      // Changes made during build/install are retained. Skip this stale attempt;
      // finally schedules one subsequent, complete cycle after this one ends.
      if (target.hasBuild) await this.build(target);
      if (this.closed || target.dirty) return;
      const result = await this.processes.install(target.source, target.trust);
      this.log(`[plugin-watch] reloaded ${target.id}@${result.plugin.version} generation=${result.generation}`);
    } catch (error) {
      if (error instanceof AlreadyInstalledError) this.log(`[plugin-watch] ${target.id}: source unchanged`);
      else this.log(`[plugin-watch] ${target.id}: reload failed; previous release kept: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (target.dirty && !this.closed) {
        clearTimeout(target.timer);
        target.timer = undefined;
      }
      target.running = false;
      if (target.dirty && !this.closed) this.schedule(target);
    }
  }

  private async build(target: WatchTarget) {
    this.log(`[plugin-watch] building ${target.id}…`);
    const executable = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    const child = spawn(executable, ["--silent", "run", "build"], {
      cwd: target.source,
      env: { ...process.env, NODE_ENV: "development" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    this.child = child;
    let output = "";
    child.stdout?.on("data", (chunk) => (output = `${output}${chunk}`.slice(-8000)));
    child.stderr?.on("data", (chunk) => (output = `${output}${chunk}`.slice(-8000)));
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    }).finally(() => {
      if (this.child === child) this.child = undefined;
    });
    if (result.code !== 0)
      throw new Error(`build exited ${result.code ?? `without a status (${result.signal ?? "unknown signal"})`}${output ? `: ${output.trim()}` : ""}`);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.refresh);
    for (const target of this.targets.values()) {
      clearTimeout(target.timer);
      target.watcher?.close();
    }
    this.targets.clear();
    if (this.child?.exitCode === null && this.child.signalCode === null) {
      try {
        if (this.child.pid && process.platform !== "win32") process.kill(-this.child.pid, "SIGTERM");
        else this.child.kill("SIGTERM");
      } catch {
        /* already exited */
      }
    }
    await Promise.allSettled([...this.operations]);
  }
}
