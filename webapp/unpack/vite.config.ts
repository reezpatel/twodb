import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";

export default defineConfig({
  base: "/unpack/",
  plugins: [react(), tailwindcss()],
  build: { assetsInlineLimit: 0 },
  // Start TwoDB with TWODB_PUBLIC_URL=http://localhost:5178 and sign in at the hub there.
  server: { port: 5178, strictPort: true, proxy: { "^/(?!unpack)": { target: server, ws: true } } },
});
