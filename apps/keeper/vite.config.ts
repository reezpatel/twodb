import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // A native app must ship one React runtime, including workspace packages with peer dependencies.
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^react$/, replacement: fileURLToPath(new URL("./node_modules/react/index.js", import.meta.url)) },
      { find: /^react-dom$/, replacement: fileURLToPath(new URL("./node_modules/react-dom/index.js", import.meta.url)) },
    ],
  },
  clearScreen: false,
  build: { target: "safari16", assetsInlineLimit: 0 },
  server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
});
