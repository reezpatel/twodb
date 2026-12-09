import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const contentTypes: Record<string, string> = {
  "sw.js": "text/javascript; charset=utf-8",
  "manifest.webmanifest": "application/manifest+json",
  "offline.html": "text/html; charset=utf-8",
  "icon-192.png": "image/png",
  "icon-512.png": "image/png",
};
const publicOrigin = new URL(process.env.TWODB_CONSOLE_URL ?? "http://localhost:6522");
const certPath = path.resolve(import.meta.dirname, "../../../.dev-certs/dev.pem");
const keyPath = path.resolve(import.meta.dirname, "../../../.dev-certs/dev-key.pem");
const https =
  process.env.TWODB_CONSOLE_HTTPS === "true"
    ? existsSync(certPath) && existsSync(keyPath)
      ? { cert: readFileSync(certPath), key: readFileSync(keyPath) }
      : (() => {
          throw new Error("v3 HTTPS requires .dev-certs/dev.pem and dev-key.pem; run tools/dev-certs.sh");
        })()
    : undefined;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "twodb-console-pwa",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
          if (process.env.TWODB_CONSOLE_REDIRECT_ORIGIN === "true" && req.headers.host) {
            const requestHost = req.headers.host.split(":")[0].toLowerCase();
            if (requestHost !== publicOrigin.hostname.toLowerCase()) {
              res.statusCode = 308;
              res.setHeader("location", new URL(req.url ?? "/", publicOrigin).toString());
              res.end();
              return;
            }
          }
          const name = pathname.startsWith("/assets/") ? pathname.slice("/assets/".length) : "";
          if (req.method === "GET" && name in contentTypes) {
            try {
              const body = await readFile(path.join(server.config.root, "src", name));
              res.statusCode = 200;
              res.setHeader("content-type", contentTypes[name]);
              res.setHeader("cache-control", "no-cache");
              if (name === "sw.js") res.setHeader("service-worker-allowed", "/");
              res.end(body);
            } catch {
              next();
            }
            return;
          }
          if (req.method === "GET" && pathname === "/assets/main.js") {
            req.url = "/src/main.tsx";
            next();
            return;
          }
          if (
            req.method === "GET" &&
            req.headers.accept?.includes("text/html") &&
            !pathname.startsWith("/api/") &&
            !pathname.startsWith("/plugin-assets/") &&
            !pathname.startsWith("/assets/")
          ) {
            const template = await readFile(path.join(server.config.root, "src/index.html"), "utf8");
            const html = template
              .replace('<link rel="stylesheet" href="/assets/styles.css">', "")
              .replace(
                '<script type="module" src="/assets/main.js"></script>',
                '<script type="module" src="/@vite/client"></script><script type="module" src="/src/main.tsx"></script>',
              );
            res.statusCode = 200;
            res.setHeader("content-type", "text/html; charset=utf-8");
            res.end(await server.transformIndexHtml(req.url ?? "/", html));
            return;
          }
          next();
        });
      },
      closeBundle() {
        execFileSync(process.execPath, ["scripts/finalize-pwa.mjs"], { stdio: "inherit" });
      },
    },
  ],
  // Library builds do not apply Vite's app-mode NODE_ENV replacement. Without
  // this, React's CommonJS entry reads `process.env` and crashes the browser.
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  server: {
    host: "0.0.0.0",
    port: Number(process.env.TWODB_CONSOLE_WEBAPP_PORT ?? 6522),
    strictPort: true,
    allowedHosts: [publicOrigin.hostname],
    ...(https ? { https } : {}),
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.TWODB_CONSOLE_PORT ?? "6422"}`, ws: true },
      "/plugin-assets": { target: `http://127.0.0.1:${process.env.TWODB_CONSOLE_PORT ?? "6422"}` },
      "/healthz": { target: `http://127.0.0.1:${process.env.TWODB_CONSOLE_PORT ?? "6422"}` },
      "/apps": { target: `http://127.0.0.1:${process.env.TWODB_CONSOLE_PORT ?? "6422"}` },
    },
  },
  build: {
    lib: { entry: "src/main.tsx", formats: ["es"], fileName: () => "main.js" },
    rollupOptions: {
      external: [],
      preserveEntrySignatures: false,
      output: { assetFileNames: (asset) => (asset.name?.endsWith(".css") ? "styles.css" : "assets/[name][extname]") },
    },
  },
});
