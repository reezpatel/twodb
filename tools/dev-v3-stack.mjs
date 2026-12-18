import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicOrigin = new URL(process.env.TWODB_CONSOLE_URL ?? "https://divine.local:6522");
if (!/^https?:$/.test(publicOrigin.protocol)) throw new Error("TWODB_CONSOLE_URL must use HTTP or HTTPS");
const backendPort = process.env.TWODB_CONSOLE_PORT ?? "6422";
const webappPort = process.env.TWODB_CONSOLE_WEBAPP_PORT ?? (publicOrigin.port || "6522");
const storybookPort = process.env.TWODB_STORYBOOK_PORT ?? "6520";
const workDir = path.resolve(root, process.env.TWODB_CONSOLE_WORK_DIR ?? ".twodb-console-v3");
const preinstall =
  process.env.PRE_INSTALL_PLUGIN ??
  [
    path.join(root, "plugins/dispatch"),
    path.join(root, "plugins/two-router"),
    path.join(root, "plugins/keypad"),
    path.join(root, "plugins/toolkit"),
    path.join(root, "plugins/engage"),
    path.join(root, "plugins/toodle"),
    path.join(root, "plugins/repack"),
    path.join(root, "plugins/decode"),
    path.join(root, "plugins/layer"),
    path.join(root, "plugins/fincal"),
    path.join(root, "plugins/tactick"),
    path.join(root, "plugins/kinetic"),
    path.join(root, "plugins/inkeep"),
    path.join(root, "plugins/twodrive"),
  ].join(",");

// Pass variables, rather than mutable process.env, to avoid the app-generic
// PORT=6401 in the repository .env leaking into either side of the stack.
const shared = {
  ...process.env,
  TWODB_DEV_AUTH: "false",
  TWODB_CONSOLE_URL: publicOrigin.origin,
  TWODB_CONSOLE_PORT: backendPort,
  TWODB_CONSOLE_WEBAPP_PORT: webappPort,
  TWODB_CONSOLE_HTTPS: publicOrigin.protocol === "https:" ? "true" : "false",
  TWODB_CONSOLE_REDIRECT_ORIGIN: "true",
};
const backend = spawn(
  process.execPath,
  [path.join(root, "apps/twodb-console/node_modules/tsx/dist/cli.mjs"), "watch", "--env-file-if-exists=../../.env", "src/index.ts"],
  {
    cwd: path.join(root, "apps/twodb-console"),
    env: {
      ...shared,
      HOST: process.env.TWODB_CONSOLE_HOST ?? "0.0.0.0",
      PORT: backendPort,
      CONSOLE_URL: publicOrigin.origin,
      PUBLIC_SCHEME: publicOrigin.protocol === "https:" ? "https" : "http",
      // The public origin may be an HTTPS LAN IP. Keep its configured hostname as
      // the WebAuthn RP ID; the dev webapp redirects IP requests to that hostname.
      DOMAIN: process.env.TWODB_CONSOLE_DOMAIN ?? publicOrigin.hostname,
      PASSKEY_RP_ID: process.env.TWODB_PASSKEY_RP_ID ?? process.env.PASSKEY_RP_ID ?? publicOrigin.hostname,
      PRE_INSTALL_PLUGIN: preinstall,
      PLUGIN_WATCH_LOCAL: process.env.PLUGIN_WATCH_LOCAL ?? "true",
      PLUGIN_WATCH_ALLOW_NONLOCAL_DOMAIN: "true",
      WORK_DIR: workDir,
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? process.env.TWODB_S3_ENDPOINT ?? "http://localhost:9000",
      // Where clients reach the bucket; used only to sign presigned URLs. Defaults to S3_ENDPOINT (unset here
      // so the console's own default applies, which keeps the two in sync).
      ...(process.env.S3_PUBLIC_ENDPOINT ?? process.env.TWODB_S3_PUBLIC_ENDPOINT
        ? { S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT ?? process.env.TWODB_S3_PUBLIC_ENDPOINT }
        : {}),
      S3_REGION: process.env.S3_REGION ?? process.env.TWODB_S3_REGION ?? "us-east-1",
      S3_BUCKET: process.env.S3_BUCKET ?? process.env.TWODB_S3_BUCKET ?? "twodb",
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? process.env.TWODB_S3_ACCESS_KEY_ID ?? "twodb",
      S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? process.env.TWODB_S3_SECRET_ACCESS_KEY ?? "twodb-secret",
      S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE ?? process.env.TWODB_S3_FORCE_PATH_STYLE ?? "true",
    },
    stdio: "inherit",
  },
);
const webapp = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "0.0.0.0", "--port", webappPort, "--strictPort"], {
  cwd: path.join(root, "apps/twodb-console/webapp"),
  env: shared,
  stdio: "inherit",
});
const storybook = spawn(
  process.execPath,
  [path.join(root, "blocks/node_modules/storybook/dist/bin/dispatcher.js"), "dev", "-p", storybookPort, "--host", "0.0.0.0", "--no-open", "--exact-port"],
  {
    cwd: path.join(root, "blocks"),
    env: shared,
    stdio: "inherit",
  },
);
const children = [backend, webapp, storybook];
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  const forceExit = setTimeout(() => process.exit(code), 5_000);
  forceExit.unref();
  Promise.allSettled(
    children.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve(undefined);
          child.once("exit", resolve);
        }),
    ),
  ).then(() => {
    process.exitCode = code;
    clearTimeout(forceExit);
  });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));
for (const child of children) {
  child.once("error", (error) => {
    console.error(`[v3-stack] ${error.message}`);
    stop(1);
  });
  child.once("exit", (code, signal) => {
    if (!stopping) {
      console.error(`[v3-stack] A service exited${signal ? ` (${signal})` : ` with code ${code ?? 1}`}; stopping the stack.`);
      stop(code ?? 1);
    }
  });
}

console.log(`[v3-stack] TwoDB Console: ${publicOrigin.origin}`);
console.log(`[v3-stack] Blocks Storybook: http://${publicOrigin.hostname}:${storybookPort}`);
console.log(`[v3-stack] Backend: http://127.0.0.1:${backendPort}; state: ${workDir}`);
console.log(`[v3-stack] Plugin preinstall: ${preinstall || "disabled"}`);
if (publicOrigin.protocol === "https:") {
  console.log("[v3-stack] Using .dev-certs/dev.pem; trust .dev-certs/rootCA.pem on other devices to remove the certificate warning.");
}
