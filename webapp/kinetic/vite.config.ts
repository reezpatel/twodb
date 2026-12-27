import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";

export default defineConfig({
  base: "/kinetic/",
  plugins: [react(), tailwindcss()],
  // The server allows no `data:` addresses for fonts and scripts.
  build: { assetsInlineLimit: 0 },
  // For `pnpm dev`: start the server with TWODB_PUBLIC_URL=http://localhost:5191, and sign in at the hub there.
  server: { port: 5191, strictPort: true, proxy: { "^/(?!kinetic)": { target: server, ws: true } } },
});
