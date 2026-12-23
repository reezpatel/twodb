import { deflateRawSync, crc32 } from "node:zlib";
import * as fs from "node:fs/promises";
import path from "node:path";

/** ZIP writer with sorted paths, fixed timestamps and normalized file modes: no build-time bytes. */
export async function packageExtension(root = import.meta.dirname, version = process.argv[2]) {
  const source = path.join(root, "dist");
  const manifest = JSON.parse(await fs.readFile(path.join(source, "manifest.json"), "utf8"));
  if (version && manifest.version !== version) throw new Error(`Extension manifest ${manifest.version} does not match release ${version}`);
  if (manifest.manifest_version !== 3 || manifest.background?.service_worker !== "background.js") throw new Error("Invalid MV3 manifest");
  const allowed = new Set(["manifest.json", "background.js", "popup.js", "options.js", "popup.html", "options.html", "styles.css", "icon-16.png", "icon-32.png", "icon-48.png", "icon-128.png"]);
  const files = (await fs.readdir(source)).filter((file) => allowed.has(file)).sort();
  if (files.length !== allowed.size) throw new Error(`Missing or unexpected extension build files: ${[...allowed].filter((file) => !files.includes(file)).join(", ")}`);
  for (const file of files) if (file.endsWith(".js") && /(?:sourceMappingURL|twopin|\/cli\/exchange)/i.test(await fs.readFile(path.join(source, file), "utf8"))) throw new Error(`Unexpected legacy or source-map reference in ${file}`);
  const local = [], central = [];
  let offset = 0;
  for (const name of files) {
    const bytes = await fs.readFile(path.join(source, name));
    const filename = Buffer.from(name);
    const compressed = deflateRawSync(bytes, { level: 9 });
    const crc = crc32(bytes) >>> 0 >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(0, 10); header.writeUInt16LE(33, 12); // 1980-01-01 00:00:00
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(filename.length, 26); header.writeUInt16LE(0, 28);
    local.push(header, filename, compressed);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(0x0314, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8); directory.writeUInt16LE(8, 10);
    directory.writeUInt16LE(0, 12); directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(bytes.length, 24);
    directory.writeUInt16LE(filename.length, 28); directory.writeUInt16LE(0, 30); directory.writeUInt16LE(0, 32); directory.writeUInt16LE(0, 34); directory.writeUInt16LE(0, 36); directory.writeUInt32LE((0o100644 << 16) >>> 0, 38); directory.writeUInt32LE(offset, 42);
    central.push(directory, filename); offset += header.length + filename.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...local, directory, end]);
  const file = path.join(root, `inkeep-extension-${manifest.version}.zip`);
  await fs.writeFile(file, bytes);
  console.log(`${file} (${bytes.length} bytes; ${files.length} files)`);
  return file;
}
export async function verifyDeterministicPackage(root = import.meta.dirname, version = process.env.RELEASE_VERSION) {
  if (!version) throw new Error("RELEASE_VERSION is required for reproducibility verification");
  const { build } = await import("./build.mjs");
  const { createHash } = await import("node:crypto");
  process.env.RELEASE_VERSION = version;
  await build();
  const firstPath = await packageExtension(root, version);
  const first = createHash("sha256").update(await fs.readFile(firstPath)).digest("hex");
  await build();
  const secondPath = await packageExtension(root, version);
  const second = createHash("sha256").update(await fs.readFile(secondPath)).digest("hex");
  if (first !== second) throw new Error("Extension ZIP is not reproducible");
  await fs.writeFile(`${firstPath}.sha256`, `${second}  ${path.basename(secondPath)}\n`);
  console.log(`Verified reproducible extension ZIP: ${second}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.join(import.meta.dirname, "package.mjs")) await packageExtension();
