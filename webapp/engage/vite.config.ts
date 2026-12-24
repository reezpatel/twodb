import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";

export default defineConfig({
  base: "/engage/",
  plugins: [react(), tailwindcss()],
  // The server allows no `data:` addresses for fonts and scripts.
  build: { assetsInlineLimit: 0 },
  // For `pnpm dev`: start the server with TWODB_PUBLIC_URL=http://localhost:5174, and sign in at the hub there.
  server: { port: 5174, strictPort: true, proxy: { "^/(?!engage)": { target: server, ws: true } } },
});
