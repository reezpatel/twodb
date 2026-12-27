import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: "safari16", assetsInlineLimit: 0, rolldownOptions: { input: ["index.html", "particle.html"] } },
  server: { host: "0.0.0.0", port: 5174, strictPort: true },
});

