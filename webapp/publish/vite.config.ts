import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";

export default defineConfig({
  base: "/publish/",
  plugins: [react(), tailwindcss()],
  build: { assetsInlineLimit: 0 },
  // Start TwoDB with TWODB_PUBLIC_URL=http://localhost:5182 and sign in at the hub there.
  server: { port: 5182, strictPort: true, proxy: { "^/(?!publish)": { target: server, ws: true } } },
});
