import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

// Tauri loads the built assets from the app bundle, not a dev server, in release builds; `dev` uses
// the server URL printed by `tauri android dev` (TAURI_DEV_HOST / config `build.devUrl`).
const host = process.env.TAURI_DEV_HOST;
export default defineConfig({
  plugins: [tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: host || false, hmr: host ? { protocol: "ws", host, port: 1421 } : undefined },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
});
