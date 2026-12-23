import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The server allows no `data:` addresses for fonts and scripts.
  build: { assetsInlineLimit: 0 },
  // For `pnpm dev`: start the server with TWODB_PUBLIC_URL=http://localhost:5173.
  server: { port: 5173, strictPort: true, proxy: { "/api": { target: process.env.TWODB_SERVER ?? "http://localhost:4000", ws: true } } },
});
