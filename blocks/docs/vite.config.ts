import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Several people run this dev server at once on this machine, each on another port. Vite keeps its
// optimized dependencies (one React, bundled) in one folder per project by default, and every instance
// rewrites it: a page that was served by one instance then loads React from another, and React is there
// twice ("Invalid hook call"). So each instance keeps its own.
const port = Number(process.env.PORT ?? 5174);
const cacheDir = process.env.VITE_CACHE ?? `node_modules/.vite-${port}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  cacheDir,
  build: { target: "safari16", assetsInlineLimit: 0, rolldownOptions: { input: ["index.html", "particle.html"] } },
  server: { host: "0.0.0.0", port, strictPort: true },
});

