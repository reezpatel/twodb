import * as path from "node:path";
import type { ConsoleDatabase } from "../db/schema.js";
import { AlreadyInstalledError } from "./service.js";

const remote = (source: string) => source.startsWith("npm:") || source.startsWith("oci:") || source.startsWith("github:") || source.startsWith("https://");
export const canonicalSource = (source: string) => (remote(source) ? source : path.resolve(source));

type Install = (source: string) => Promise<{ plugin: { id: string; version: string } }>;

/**
 * Boot-time plugin sync for `PRE_INSTALL_PLUGIN`.
 *  - not installed yet → install, logging and skipping failures so one unavailable package cannot crash the console;
 *  - already installed → try an upgrade. `install` is the single decision point: an identical build throws
 *    `AlreadyInstalledError` (no-op), a changed build becomes a new generation that is health-checked and, if it fails,
 *    rolled back to the release that was running. npm `@latest` sources retain that source, so each console restart
 *    resolves the current release. Upgrade failures are logged, never fatal.
 * Returns the sources that need the (slow, content-hashing) upgrade check so the caller can run it after listening.
 */
export async function preinstallMissing(db: ConsoleDatabase, sources: readonly string[], install: Install, log: (line: string) => void = console.log) {
  const existing: string[] = [];
  for (const source of sources) {
    const installed = await db
      .selectFrom("installed_plugin")
      .select(["id", "desired_state", "status"])
      .where("source", "=", canonicalSource(source))
      .executeTakeFirst();
    if (installed?.status === "uninstalled") {
      log(`[console] skipped removed ${source}; use Add app to reinstall it`);
      continue;
    }
    if (installed) {
      if (installed.desired_state === "stopped") continue;
      existing.push(source);
      continue;
    }
    try {
      log(`[console] preinstalling ${source}`);
      const result = await install(source);
      log(`[console] preinstalled ${result.plugin.id}@${result.plugin.version}`);
    } catch (error) {
      log(`[console] preinstall of ${source} failed; continuing without it: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return existing;
}

export async function upgradeInstalled(sources: readonly string[], install: Install, log: (line: string) => void = console.log) {
  for (const source of sources) {
    try {
      const result = await install(source);
      log(`[console] upgraded ${result.plugin.id} to ${result.plugin.version}`);
    } catch (error) {
      if (error instanceof AlreadyInstalledError) continue;
      log(`[console] upgrade of ${source} failed; the running release was kept: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
