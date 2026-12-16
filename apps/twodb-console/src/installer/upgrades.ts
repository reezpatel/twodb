import type { ConsoleDatabase } from "../db/schema.js";
import type { ConsoleConfig } from "../config.js";
import { availablePackageVersion, isNewerPackageVersion, npmPackageRegistry, upgradeableSource, type PackageRegistry } from "../artifacts/registry.js";
import { AlreadyInstalledError } from "./service.js";

export interface PackageUpgrade {
  id: string;
  name: string;
  currentVersion: string;
  availableVersion: string;
  source: string;
}

export interface PackageCheckIssue {
  id: string;
  name: string;
  message: string;
}

/** Reads only registry metadata. An unavailable registry never hides the other packages' releases. */
export async function listPackageUpgrades(db: ConsoleDatabase, config: ConsoleConfig, registry: PackageRegistry = npmPackageRegistry(config)) {
  const rows = await db
    .selectFrom("installed_plugin")
    .select(["id", "name", "version", "source"])
    .where("status", "!=", "uninstalled")
    .orderBy("name", "asc")
    .execute();
  const checked = await Promise.all(
    rows.map(async (plugin) => {
      const target = upgradeableSource(plugin.source);
      if (!target) return { plugin, availableVersion: null, issue: null };
      try {
        return { plugin, availableVersion: await availablePackageVersion(target.source, registry), issue: null };
      } catch (error) {
        return {
          plugin,
          availableVersion: null,
          issue: { id: plugin.id, name: plugin.name, message: error instanceof Error ? error.message : "Unable to check this package" },
        };
      }
    }),
  );
  const upgrades: PackageUpgrade[] = [];
  const issues: PackageCheckIssue[] = [];
  for (const { plugin, availableVersion, issue } of checked) {
    if (issue) issues.push(issue);
    if (availableVersion && isNewerPackageVersion(plugin.version, availableVersion))
      upgrades.push({ id: plugin.id, name: plugin.name, currentVersion: plugin.version, availableVersion, source: plugin.source });
  }
  return { upgrades, issues, checkedAt: new Date().toISOString() };
}

/** Resolve the batch's advertised release to an immutable artifact; the installer verifies it before activation. */
export function immutablePackageSource(source: string, version: string): string {
  const target = upgradeableSource(source);
  if (!target) throw new Error("Only npm and GHCR package sources can be upgraded");
  if (target.kind === "npm") return `npm:${target.packageName}@${version}`;
  return `oci:ghcr.io/${target.packageName}:${version}`;
}

type Install = (source: string, trust?: "internal" | "external") => Promise<{ plugin: { id: string; version: string }; generation: number; digest: string }>;

/** Sequential worker updates avoid restarting the entire app set at once. A failed update never skips the next one. */
export async function upgradePackages(db: ConsoleDatabase, config: ConsoleConfig, install: Install, registry?: PackageRegistry) {
  const available = await listPackageUpgrades(db, config, registry);
  const results: Array<{ id: string; name: string; status: "upgraded" | "failed"; version?: string; generation?: number; message?: string }> = [];
  for (const item of available.upgrades) {
    try {
      const plugin = await db.selectFrom("installed_plugin").select(["version", "source", "trust"]).where("id", "=", item.id).executeTakeFirst();
      if (!plugin || plugin.version !== item.currentVersion || plugin.source !== item.source) {
        results.push({
          id: item.id,
          name: item.name,
          status: "failed",
          message: "The installed package changed after this check. Check again before upgrading.",
        });
        continue;
      }
      const result = await install(immutablePackageSource(plugin.source, item.availableVersion), plugin.trust);
      results.push({ id: item.id, name: item.name, status: "upgraded", version: result.plugin.version, generation: result.generation });
    } catch (error) {
      if (error instanceof AlreadyInstalledError) {
        results.push({ id: item.id, name: item.name, status: "upgraded", version: item.availableVersion });
      } else {
        results.push({
          id: item.id,
          name: item.name,
          status: "failed",
          message: error instanceof Error ? error.message : "Upgrade failed; the running release was kept",
        });
      }
    }
  }
  return {
    results,
    checkIssues: available.issues,
    succeeded: results.filter((result) => result.status === "upgraded").length,
    failed: results.filter((result) => result.status === "failed").length,
  };
}
