import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const [directory, version, repository, ...options] = process.argv.slice(2);
const registry = options.includes("--npmjs") ? "https://registry.npmjs.org" : "https://npm.pkg.github.com";
const scope = options.includes("--npmjs") ? "twodb" : repository?.split("/")[0]?.toLowerCase();
if (
  !directory ||
  !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version ?? "") ||
  !repository ||
  !scope ||
  !/^[a-z0-9-]+$/.test(scope) ||
  options.some((option) => option !== "--npmjs")
) {
  throw new Error("Usage: node tools/prepare-plugin-package.mjs <plugin-directory> <version> <owner/repo> [--npmjs]");
}
const root = path.resolve(directory);
const manifest = JSON.parse(await readFile(path.join(root, "plugin.json"), "utf8"));
// Source manifests may have independent development versions; release artifacts
// always use the tag version stamped below.
const source = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const owner = repository.split("/")[0]?.toLowerCase();
if (!owner || !/^[a-z0-9-]+$/.test(owner)) throw new Error("Invalid GitHub repository owner");
const output = path.join(root, ".release");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(path.join(root, "dist"), path.join(output, "dist"), { recursive: true });
if (manifest.ui?.icon) await cp(path.join(root, manifest.ui.icon), path.join(output, manifest.ui.icon), { recursive: true });
await cp(path.join(root, "plugin.json"), path.join(output, "plugin.json"));
await cp(path.join(root, "README.md"), path.join(output, "README.md"));
manifest.version = version;
await writeFile(path.join(output, "plugin.json"), `${JSON.stringify(manifest, null, 2)}\n`);
// Runtime dependencies are bundled into dist/server.js/ui.js. The package is
// consumed by the console's immutable artifact installer, not Node resolution.
delete source.dependencies;
delete source.devDependencies;
delete source.scripts;
source.name = `@${scope}/${source.name.split("/").pop()}`;
source.private = false;
source.version = version;
source.description = manifest.description;
source.license = "MIT";
source.repository = { type: "git", url: `git+https://github.com/${repository}.git`, directory: directory.replaceAll("\\", "/") };
source.publishConfig = { registry, access: "public" };
source.files = ["dist", "plugin.json", "README.md", "assets"];
source.exports = { "./plugin.json": "./plugin.json" };
await writeFile(path.join(output, "package.json"), `${JSON.stringify(source, null, 2)}\n`);
console.log(`${source.name}@${version}: ${output}`);
