import * as fs from "node:fs/promises";
import * as path from "node:path";

/**
 * Stage a built plugin under a unique, short plugin id for an isolated console (integration / browser tests).
 *
 * Installing a plugin provisions a PostgreSQL role + schema named after its id and ROTATES that role's
 * password. Running a test against a real plugin id (`dispatch`, `two-draw`, …) therefore re-provisions the
 * live role and locks a running console out of its own plugin (`28P01 password authentication failed`).
 * Always stage a copy under `it-<17 hex>`; the role/schema are then unique to the test run.
 *
 * The id is short on purpose: the bridge socket path must fit the Unix socket limit (108 bytes).
 */
export async function stagePluginForTest(root: string, workDir: string, pluginDir: string, name: string): Promise<{ pluginId: string; source: string }> {
  const pluginId = `it-${crypto.randomUUID().replaceAll("-", "").slice(0, 17)}`;
  const staged = path.join(workDir, "staged");
  await fs.mkdir(path.join(staged, "dist"), { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(root, pluginDir, "plugin.json"), "utf8"));
  manifest.id = pluginId;
  manifest.name = name;
  if (manifest.ui?.route) manifest.ui.route = `/${pluginId}`;
  await fs.writeFile(path.join(staged, "plugin.json"), JSON.stringify(manifest));
  for (const file of ["dist/server.js", "dist/ui.js", "dist/ui.css"]) {
    await fs.copyFile(path.join(root, pluginDir, file), path.join(staged, file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  const icon = manifest.ui?.icon ? path.join(root, pluginDir, manifest.ui.icon) : path.join(root, pluginDir, "assets/icon.svg");
  await fs.mkdir(path.join(staged, "assets"), { recursive: true });
  await fs.copyFile(icon, path.join(staged, "assets", path.basename(icon)));
  const socket = path.join(workDir, "console", "bridge", `${pluginId}-g1.sock`);
  if (socket.length >= 108) throw new Error(`bridge socket path must fit the Unix socket limit: ${socket}`);
  return { pluginId, source: staged };
}
