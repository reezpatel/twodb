import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("dist/manifest.json", root), "utf8"));
const files = [];
await walk(new URL("dist/", root), "");
files.sort((left, right) => Buffer.from(left.name).compare(Buffer.from(right.name)));
if (!files.some((file) => file.name === "manifest.json") || !files.some((file) => file.name === "background.js")) throw new Error("dist is incomplete; run the production build first.");
const local = [], central = [];
let offset = 0;
for (const file of files) {
  const name = Buffer.from(file.name);
  const data = file.data;
  const compressed = deflateRawSync(data, { level: 9 });
  const crc = crc32(data) >>> 0;
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
  // 1980-01-01 00:00:00: stable ZIP DOS timestamp.
  header.writeUInt16LE(0, 10); header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26); header.writeUInt16LE(0, 28);
  local.push(header, name, compressed);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(0x0314, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(8, 10);
  entry.writeUInt16LE(0, 12); entry.writeUInt16LE(33, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(data.length, 24);
  entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(0, 30); entry.writeUInt32LE(0, 34); entry.writeUInt16LE(0, 38); entry.writeUInt32LE((0o100644 << 16) >>> 0, 38); entry.writeUInt32LE(offset, 42);
  central.push(entry, name);
  offset += header.length + name.length + compressed.length;
}
const centralSize = central.reduce((sum, item) => sum + item.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
const archive = Buffer.concat([...local, ...central, end]);
const base = `keeper-extension-${manifest.version}`;
await writeFile(new URL(`${base}.zip`, root), archive);
const hash = createHash("sha256").update(archive).digest("hex");
await writeFile(new URL(`${base}.zip.sha256`, root), `${hash}  ${base}.zip\n`);
console.log(`${base}.zip (${files.length} files, ${archive.length} bytes)\nsha256 ${hash}`);

async function walk(directory, prefix) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) await walk(url, `${prefix}${entry.name}/`);
    else if (entry.isFile() && !entry.name.endsWith(".map")) files.push({ name: `${prefix}${entry.name}`, data: await readFile(url) });
  }
}
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return crc ^ 0xffffffff;
}
