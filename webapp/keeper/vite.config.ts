import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = process.env.TWODB_SERVER ?? "http://localhost:4000";
export default defineConfig({
  base: "/keeper/",
  plugins: [react(), tailwindcss()],
  build: { assetsInlineLimit: 0 },
  server: { port: 5182, strictPort: true, proxy: { "^/(?!keeper)": { target: server, ws: true } } },
});
