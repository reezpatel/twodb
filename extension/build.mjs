import * as esbuild from "esbuild";
import * as fs from "node:fs/promises";
import path from "node:path";

export const root = import.meta.dirname;
export const manifest = JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8"));
// Release builds may inject the current tag so the source package can remain stable
// between runtime changes; CI passes RELEASE_VERSION only when publishing.
if (process.env.RELEASE_VERSION) manifest.version = process.env.RELEASE_VERSION;
const common = { bundle: true, packages: "bundle", format: "esm", platform: "browser", target: "chrome110", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" }, sourcemap: false, minify: false, logLevel: "info" };

export async function buildCss() {
  const { build } = await import("vite");
  const tailwindcss = (await import("@tailwindcss/vite")).default;
  const out = path.join(root, "dist/.css");
  await build({ root, configFile: false, logLevel: "warn", plugins: [tailwindcss()], build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 200_000, cssCodeSplit: false, rollupOptions: { input: path.join(root, "src/css-entry.js"), output: { assetFileNames: "styles[extname]", entryFileNames: "css-entry.js" } } } });
  await fs.copyFile(path.join(out, "styles.css"), path.join(root, "dist/styles.css"));
  await fs.rm(out, { recursive: true, force: true });
}

export async function renderIcons() {
  const { PNG } = await import("pngjs");
  for (const size of [16, 32, 48, 128]) {
    const png = new PNG({ width: size, height: size });
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = Math.min(x, size - 1 - x), dy = Math.min(y, size - 1 - y);
      const radius = size * .22;
      const cornerX = Math.max(0, radius - dx), cornerY = Math.max(0, radius - dy);
      if (cornerX && cornerY && cornerX ** 2 + cornerY ** 2 > radius ** 2) continue;
      const nx = (x + .5) / size, ny = (y + .5) / size;
      const pin = ((nx - .5) ** 2 + (ny - .36) ** 2 < .105 ** 2) || (ny >= .34 && ny <= .70 && Math.abs(nx - .5) < (ny - .27) * .45);
      const hole = (nx - .5) ** 2 + (ny - .36) ** 2 < .035 ** 2;
      const stem = ny >= .70 && ny <= .84 && Math.abs(nx - .5) < (ny - .64) * .34;
      const index = (y * size + x) * 4;
      png.data[index] = pin || stem ? hole ? 28 : 250 : 28;
      png.data[index + 1] = pin || stem ? hole ? 25 : 249 : 25;
      png.data[index + 2] = pin || stem ? hole ? 23 : 247 : 23;
      png.data[index + 3] = 255;
    }
    await fs.writeFile(path.join(root, "dist", `icon-${size}.png`), PNG.sync.write(png));
  }
}

export async function build() {
  await fs.rm(path.join(root, "dist"), { recursive: true, force: true });
  await fs.mkdir(path.join(root, "dist"), { recursive: true });
  await Promise.all([
    esbuild.build({ ...common, entryPoints: { background: path.join(root, "src/background.ts") }, outdir: path.join(root, "dist") }),
    esbuild.build({ ...common, entryPoints: { popup: path.join(root, "src/popup/main.tsx"), options: path.join(root, "src/options/main.tsx") }, outdir: path.join(root, "dist") }),
    fs.cp(path.join(root, "public"), path.join(root, "dist"), { recursive: true }),
  ]);
  await buildCss();
  await renderIcons();
  await fs.writeFile(path.join(root, "dist/manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log("Inkeep extension built in extension/dist");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(root, "build.mjs")) await build();
