import { deflateSync } from "node:zlib";

// A small deterministic PNG encoder keeps PWA icon generation dependency-free.
// The artwork is a simple geometric database/console mark with a safe central
// zone, so the same image is suitable for Android maskable icon cropping.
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

function renderIcon(size) {
  const scale = size / 512;
  const background = [32, 42, 35];
  const green = [199, 230, 183];
  const dark = [32, 42, 35];
  const accent = [116, 156, 112];
  const pixels = Buffer.alloc(size * (size * 4 + 1));

  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    pixels[row] = 0; // PNG filter: none
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale;
      const py = (y + 0.5) / scale;
      let color = background;

      // Rounded-square console tile, entirely within the maskable safe zone.
      const left = 116,
        right = 396,
        top = 116,
        bottom = 396,
        radius = 64;
      const cx = Math.max(left + radius, Math.min(px, right - radius));
      const cy = Math.max(top + radius, Math.min(py, bottom - radius));
      const inside =
        px >= left &&
        px <= right &&
        py >= top &&
        py <= bottom &&
        ((px >= left + radius && px <= right - radius) || (py >= top + radius && py <= bottom - radius) || (px - cx) ** 2 + (py - cy) ** 2 <= radius ** 2);
      if (inside) color = green;

      // Three stacked data rows with a vertical console spine.
      if (px >= 174 && px <= 194 && py >= 184 && py <= 328) color = dark;
      for (const y0 of [174, 232, 290]) {
        const inRow = px >= 174 && px <= 338 && py >= y0 && py <= y0 + 38;
        if (inRow) color = dark;
        const dot = (px - 208) ** 2 + (py - (y0 + 19)) ** 2 <= 8 ** 2;
        if (dot) color = green;
      }
      // Small lower-right status indicator.
      if ((px - 352) ** 2 + (py - 352) ** 2 <= 22 ** 2) color = accent;

      const offset = row + 1 + x * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = 255;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function createIcon(size) {
  if (size !== 192 && size !== 512) throw new Error(`Unsupported icon size: ${size}`);
  return renderIcon(size);
}
