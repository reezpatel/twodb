import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createIcon } from "./generate-icons.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const source = path.join(root, "src");
await mkdir(dist, { recursive: true });

// Icons are deterministic generated source assets, and are also copied to src
// so the development server serves the exact same PNGs as the production build.
for (const size of [192, 512]) {
  const icon = await createIcon(size);
  await writeFile(path.join(dist, `icon-${size}.png`), icon);
  await writeFile(path.join(source, `icon-${size}.png`), icon);
}

const shellFiles = ["main.js", "styles.css", "manifest.webmanifest", "offline.html", "icon-192.png", "icon-512.png"];
for (const name of ["index.html", "manifest.webmanifest", "offline.html"]) {
  await writeFile(path.join(dist, name), await readFile(path.join(source, name)));
}

const digest = createHash("sha256");
for (const name of shellFiles) {
  digest.update(name);
  digest.update(await readFile(path.join(dist, name)));
}
const shellVersion = digest.copy().digest("hex").slice(0, 16);
const workerTemplate = await readFile(path.join(source, "sw.js"), "utf8");
const placeholder = "__TWODB_SHELL_VERSION__";
if (!workerTemplate.includes(placeholder)) throw new Error("Service-worker cache version placeholder is missing");
// Hash worker code too: even a fetch-policy-only change must use a fresh
// cache, leaving the previous complete shell intact until activation cleanup.
digest.update("sw.js");
digest.update(workerTemplate);
const cacheVersion = digest.copy().digest("hex").slice(0, 16);
await writeFile(path.join(dist, "sw.js"), workerTemplate.replace(placeholder, cacheVersion));
console.log(`TwoDB PWA shell: ${shellFiles.length + 1} files, assets ${shellVersion}, cache ${cacheVersion}`);
