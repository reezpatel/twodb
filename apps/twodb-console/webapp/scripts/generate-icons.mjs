import { readFile } from "node:fs/promises";
import { deflateSync, inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Resize the repository's real TwoDB artwork without adding a native image
// dependency to the console build. The source is non-interlaced 8-bit RGBA.
const sourcePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../assets/twodb.png");
let sourcePromise;

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

async function readPng() {
  sourcePromise ??= readFile(sourcePath).then((bytes) => {
    if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("TwoDB icon is not a PNG");
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (bytes[24] !== 8 || bytes[25] !== 6 || bytes[26] !== 0 || bytes[28] !== 0) throw new Error("TwoDB icon must be non-interlaced 8-bit RGBA");
    const chunks = [];
    for (let offset = 8; offset < bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      if (type === "IDAT") chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
      offset += length + 12;
    }
    const filtered = inflateSync(Buffer.concat(chunks));
    const pixels = Buffer.alloc(width * height * 4);
    const stride = width * 4;
    for (let y = 0; y < height; y++) {
      const filter = filtered[y * (stride + 1)];
      for (let x = 0; x < stride; x++) {
        const raw = filtered[y * (stride + 1) + 1 + x];
        const left = x >= 4 ? pixels[y * stride + x - 4] : 0;
        const above = y > 0 ? pixels[(y - 1) * stride + x] : 0;
        const diagonal = y > 0 && x >= 4 ? pixels[(y - 1) * stride + x - 4] : 0;
        if (filter > 4) throw new Error(`Unsupported PNG filter ${filter}`);
        const predictor =
          filter === 1 ? left : filter === 2 ? above : filter === 3 ? Math.floor((left + above) / 2) : filter === 4 ? paeth(left, above, diagonal) : 0;
        pixels[y * stride + x] = (raw + predictor) & 0xff;
      }
    }
    return { width, height, pixels };
  });
  return sourcePromise;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[n] = value >>> 0;
}
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function encode(width, height, pixels) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const offset = y * (width * 4 + 1);
    pixels.copy(rows, offset + 1, y * width * 4, (y + 1) * width * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function createIcon(size) {
  if (size !== 192 && size !== 512) throw new Error(`Unsupported icon size: ${size}`);
  const source = await readPng();
  if (size === source.width && size === source.height) return Buffer.from(await readFile(sourcePath));
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = ((x + 0.5) * source.width) / size - 0.5;
      const sy = ((y + 0.5) * source.height) / size - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const y0 = Math.max(0, Math.floor(sy));
      const x1 = Math.min(source.width - 1, x0 + 1);
      const y1 = Math.min(source.height - 1, y0 + 1);
      const fx = Math.max(0, sx - x0);
      const fy = Math.max(0, sy - y0);
      for (let channel = 0; channel < 4; channel++) {
        const top = source.pixels[(y0 * source.width + x0) * 4 + channel] * (1 - fx) + source.pixels[(y0 * source.width + x1) * 4 + channel] * fx;
        const bottom = source.pixels[(y1 * source.width + x0) * 4 + channel] * (1 - fx) + source.pixels[(y1 * source.width + x1) * 4 + channel] * fx;
        pixels[(y * size + x) * 4 + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return encode(size, size, pixels);
}

// Useful to assert the generated files came from the requested source.
export async function sourceDigest() {
  return createHash("sha256")
    .update(await readFile(sourcePath))
    .digest("hex");
}
