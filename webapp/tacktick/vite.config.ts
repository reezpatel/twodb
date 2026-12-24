import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";

export default defineConfig({
  base: "/tacktick/",
  plugins: [react(), tailwindcss()],
  // The server allows no `data:` addresses for fonts and scripts.
  build: { assetsInlineLimit: 0 },
  // For `pnpm dev`: start the server with TWODB_PUBLIC_URL=http://localhost:5175, and sign in at the hub there.
  server: { port: 5175, strictPort: true, proxy: { "^/(?!tacktick)": { target: server, ws: true } } },
});
