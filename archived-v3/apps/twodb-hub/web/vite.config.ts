import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 6530,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:6531", ws: true } },
  },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
});
