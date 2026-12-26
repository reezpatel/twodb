import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
const version = process.env.RELEASE_VERSION?.trim();
if (version) {
  if (!/^\d{1,3}(\.\d{1,3}){0,3}$/.test(version) || version.split(".").some((part) => Number(part) > 65535)) throw new Error("RELEASE_VERSION must be a valid Chrome version (up to four 0..65535 components).");
  manifest.version = version;
}
await writeFile(new URL("dist/manifest.json", root), JSON.stringify(manifest, null, 2) + "\n");
for (const size of [16, 32, 48, 128]) {
  await mkdir(new URL("dist/icons/", root), { recursive: true });
  await writeFile(new URL(`dist/icons/${size}.png`, root), icon(size));
}
for (const file of ["popup.html", "options.html", "sidepanel.html", "background.js"]) await copyFile(new URL(`dist/${file}`, root), new URL(`dist/${file}`, root));
console.log(`Keeper ${manifest.version}: manifest and deterministic icons copied.`);

function icon(size) {
  const width = size, height = size;
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 4;
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      const radius = size / 5;
      const inRounded = edge > 0 || (x > radius && x < width - radius) || (y > radius && y < height - radius);
      pixels[offset] = 24; pixels[offset + 1] = 24; pixels[offset + 2] = 27; pixels[offset + 3] = inRounded ? 255 : 0;
      // A small bookmark silhouette, generated rather than copied from legacy artwork.
      const left = size * 0.31, right = size * 0.69, top = size * 0.2, bottom = size * 0.8;
      if (x >= left && x < right && y >= top && y < bottom && (y < size * 0.65 || Math.abs(x - size / 2) > (y - size * 0.65) * 0.6)) {
        pixels[offset] = 169; pixels[offset + 1] = 193; pixels[offset + 2] = 232; pixels[offset + 3] = 255;
      }
    }
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateRawSync(pixels, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return crc ^ 0xffffffff;
}
