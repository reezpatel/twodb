import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  build: { target: "safari16", assetsInlineLimit: 0 },
  server: { port: 5178, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
});
