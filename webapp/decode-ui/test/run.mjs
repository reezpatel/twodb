// Builds the screens with a made-up worker and drives them in a real browser: CHROMIUM=.. pnpm screens
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, preview } from "vite";

const root = import.meta.dirname;
const out = mkdtempSync(join(tmpdir(), "decode-screens-"));
const config = { root, configFile: false, logLevel: "warn", plugins: [react(), tailwindcss()], build: { outDir: out, emptyOutDir: true } };
await build(config);
const server = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
const url = server.resolvedUrls.local[0].replace(/\/$/, "");
if (process.env.STAY) console.log(url);
else {
  let failed = 0;
  for (const env of [{ WIDTH: "1280" }, { WIDTH: "390" }].filter((e) => !process.env.WIDTH || process.env.WIDTH === e.WIDTH)) {
    const p = spawn(process.execPath, [join(root, "screens.mjs")], { stdio: "inherit", env: { ...process.env, ...env, URL_START: url, FOLDER: mkdtempSync(join(out, "browser-")) } });
    const code = await new Promise((r) => p.on("exit", (c) => r(c ?? 1)));
    failed ||= code;
  }
  await server.close();
  rmSync(out, { recursive: true, force: true, maxRetries: 5 });
  process.exit(failed);
}
