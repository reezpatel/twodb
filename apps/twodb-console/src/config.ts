import * as path from "node:path";
import * as fs from "node:fs/promises";
import { Config, Effect, Redacted } from "effect";
import type { ArtifactSigner } from "./artifacts/integrity.js";
import { defaultNpmPreinstallSources } from "../../../tools/plugin-release-list.mjs";

export interface ConsoleConfig {
  workDir: string;
  consoleDir: string;
  sqliteFile: string;
  domain: string;
  consoleUrl: string;
  publicScheme: "http" | "https";
  gatewayUrl: string;
  passkeyRpId: string;
  postgresAdminUrl: string;
  s3: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean };
  port: number;
  host: string;
  authSecret: string;
  preinstall: string[];
  /** Opt-in local source rebuild/reinstall. Requires an explicit local-development opt-in on non-localhost domains. */
  pluginWatch: { enabled: boolean; debounceMs: number; quietMs: number };
  plugins: {
    requireSignatures: boolean;
    signers: ArtifactSigner[];
    githubToken?: string;
    npmRegistry: string;
    sandboxExternal: boolean;
    readyTimeoutMs: number;
    invocationTimeoutMs: number;
    maxRestarts: number;
    memoryMb: number;
    cpuSeconds: number;
    maxProcesses: number;
    maxOpenFiles: number;
  };
}

export function parseSigners(input: string): ArtifactSigner[] {
  if (!input.trim()) return [];
  const parsed = JSON.parse(input) as unknown;
  if (!Array.isArray(parsed)) throw new Error("PLUGIN_TRUSTED_SIGNERS must be a JSON array");
  return parsed.map((value: any) => {
    if (
      !value ||
      typeof value.keyId !== "string" ||
      !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value.keyId) ||
      typeof value.publicKey !== "string" ||
      Buffer.from(value.publicKey, "base64").length !== 32
    )
      throw new Error("Invalid trusted artifact signer");
    return { keyId: value.keyId, publicKey: value.publicKey };
  });
}

export async function expandPreinstallSources(
  input: string,
  npmRegistry = "https://registry.npmjs.org",
  bundledRoot = process.env.TWODB_BUNDLED_PLUGIN_DIR || "/app/plugins",
): Promise<string[]> {
  const entries = input
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const expanded = await Promise.all(
    entries.map(async (entry) => {
      if (entry !== "default" && entry !== "npm-default") return [entry];
      if (entry === "npm-default") {
        if (npmRegistry.replace(/\/$/, "") !== "https://registry.npmjs.org")
          throw new Error("PRE_INSTALL_PLUGIN=npm-default requires NPM_REGISTRY=https://registry.npmjs.org");
        return defaultNpmPreinstallSources();
      }
      // GHCR images ship the release set under /app/plugins. Prefer these
      // immutable, version-matched artifacts over runtime registry downloads.
      if (process.platform === "linux") {
        const bundled = await fs.readdir(bundledRoot, { withFileTypes: true }).catch(() => []);
        if (bundled.some((item) => item.isDirectory())) {
          return bundled.filter((item) => item.isDirectory()).map((item) => path.join(bundledRoot, item.name));
        }
      }
      if (npmRegistry.replace(/\/$/, "") !== "https://registry.npmjs.org")
        throw new Error("PRE_INSTALL_PLUGIN=default requires NPM_REGISTRY=https://registry.npmjs.org outside the GHCR image");
      return defaultNpmPreinstallSources();
    }),
  );
  return [...new Set(expanded.flat())];
}

export const loadConfig = Effect.gen(function* () {
  const env = yield* Config.all({
    workDir: Config.string("WORK_DIR").pipe(Config.withDefault("./.twodb-console")),
    domain: Config.string("DOMAIN").pipe(Config.withDefault("localhost")),
    passkeyRpId: Config.string("PASSKEY_RP_ID").pipe(Config.withDefault("")),
    consoleUrl: Config.string("CONSOLE_URL").pipe(Config.withDefault("")),
    publicScheme: Config.literal("http", "https")("PUBLIC_SCHEME").pipe(Config.withDefault("https")),
    gatewayUrl: Config.string("TWODB_GATEWAY_PUBLIC_URL").pipe(Config.withDefault("")),
    postgresAdminUrl: Config.string("POSTGRES_ADMIN_URL").pipe(Config.withDefault("postgres://twodb:twodb@localhost:5432/twodb")),
    s3Endpoint: Config.string("S3_ENDPOINT").pipe(Config.withDefault("http://localhost:9000")),
    s3Region: Config.string("S3_REGION").pipe(Config.withDefault("us-east-1")),
    s3Bucket: Config.string("S3_BUCKET").pipe(Config.withDefault("twodb")),
    s3AccessKeyId: Config.string("S3_ACCESS_KEY_ID").pipe(Config.withDefault("twodb")),
    s3SecretAccessKey: Config.string("S3_SECRET_ACCESS_KEY").pipe(Config.withDefault("twodb-secret")),
    s3ForcePathStyle: Config.boolean("S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
    port: Config.integer("TWODB_CONSOLE_PORT").pipe(
      Config.orElse(() => Config.integer("PORT")),
      Config.withDefault(6422),
    ),
    host: Config.string("HOST").pipe(Config.withDefault("127.0.0.1")),
    authSecret: Config.string("AUTH_SECRET").pipe(Config.withDefault("development-only-not-for-production")),
    preinstall: Config.string("PRE_INSTALL_PLUGIN").pipe(Config.withDefault("")),
    pluginWatch: Config.boolean("PLUGIN_WATCH_LOCAL").pipe(Config.withDefault(false)),
    pluginWatchAllowNonLocalDomain: Config.boolean("PLUGIN_WATCH_ALLOW_NONLOCAL_DOMAIN").pipe(Config.withDefault(false)),
    pluginWatchDebounceMs: Config.integer("PLUGIN_WATCH_DEBOUNCE_MS").pipe(Config.withDefault(400)),
    pluginWatchQuietMs: Config.integer("PLUGIN_WATCH_QUIET_MS").pipe(Config.withDefault(800)),
    requireSignatures: Config.boolean("PLUGIN_REQUIRE_SIGNATURES").pipe(Config.withDefault(false)),
    trustedSigners: Config.string("PLUGIN_TRUSTED_SIGNERS").pipe(Config.withDefault("")),
    githubToken: Config.string("GITHUB_TOKEN").pipe(Config.withDefault("")),
    npmRegistry: Config.string("NPM_REGISTRY").pipe(Config.withDefault("https://registry.npmjs.org")),
    sandboxExternal: Config.boolean("PLUGIN_SANDBOX_EXTERNAL").pipe(Config.withDefault(true)),
    readyTimeoutMs: Config.integer("PLUGIN_READY_TIMEOUT_MS").pipe(Config.withDefault(30_000)),
    invocationTimeoutMs: Config.integer("PLUGIN_INVOCATION_TIMEOUT_MS").pipe(Config.withDefault(30_000)),
    maxRestarts: Config.integer("PLUGIN_MAX_RESTARTS").pipe(Config.withDefault(5)),
    memoryMb: Config.integer("PLUGIN_MEMORY_MB").pipe(Config.withDefault(512)),
    cpuSeconds: Config.integer("PLUGIN_CPU_SECONDS").pipe(Config.withDefault(30)),
    maxProcesses: Config.integer("PLUGIN_MAX_PROCESSES").pipe(Config.withDefault(64)),
    maxOpenFiles: Config.integer("PLUGIN_MAX_OPEN_FILES").pipe(Config.withDefault(256)),
  });
  const workDir = path.resolve(env.workDir);
  const local = env.domain === "localhost" || env.domain.endsWith(".localhost");
  const scheme = local && !env.consoleUrl ? "http" : env.publicScheme;
  if (!/^[a-z0-9.-]+$/.test(env.domain) || env.domain.includes("..")) return yield* Effect.die(new Error("DOMAIN must be a DNS hostname or localhost"));
  if (!local && (env.authSecret === "development-only-not-for-production" || env.authSecret.length < 32))
    return yield* Effect.die(new Error("AUTH_SECRET must be a strong secret of at least 32 characters outside localhost"));
  if (env.requireSignatures && env.trustedSigners.length === 0)
    return yield* Effect.die(new Error("PLUGIN_TRUSTED_SIGNERS is required when signatures are mandatory"));
  if (!local && !env.sandboxExternal) return yield* Effect.die(new Error("PLUGIN_SANDBOX_EXTERNAL cannot be disabled outside localhost"));
  return {
    workDir,
    consoleDir: path.join(workDir, "console"),
    sqliteFile: path.join(workDir, "console", "control-plane.sqlite"),
    domain: env.domain,
    passkeyRpId: env.passkeyRpId || env.domain,
    consoleUrl: env.consoleUrl || `${scheme}://${local ? `localhost:${env.port}` : `console.${env.domain}`}`,
    publicScheme: scheme,
    gatewayUrl: env.gatewayUrl || env.consoleUrl || `${scheme}://${local ? `localhost:${env.port}` : `console.${env.domain}`}`,
    postgresAdminUrl: env.postgresAdminUrl,
    s3: {
      endpoint: env.s3Endpoint,
      region: env.s3Region,
      bucket: env.s3Bucket,
      accessKeyId: env.s3AccessKeyId,
      secretAccessKey: env.s3SecretAccessKey,
      forcePathStyle: env.s3ForcePathStyle,
    },
    port: env.port,
    host: env.host,
    authSecret: env.authSecret,
    preinstall: yield* Effect.tryPromise(() => expandPreinstallSources(env.preinstall, env.npmRegistry)),
    pluginWatch: {
      enabled: env.pluginWatch && (local || env.pluginWatchAllowNonLocalDomain),
      debounceMs: Math.max(50, env.pluginWatchDebounceMs),
      quietMs: Math.max(100, env.pluginWatchQuietMs),
    },
    plugins: {
      requireSignatures: env.requireSignatures,
      signers: parseSigners(env.trustedSigners),
      githubToken: env.githubToken || undefined,
      npmRegistry: env.npmRegistry,
      sandboxExternal: env.sandboxExternal,
      readyTimeoutMs: env.readyTimeoutMs,
      invocationTimeoutMs: env.invocationTimeoutMs,
      maxRestarts: env.maxRestarts,
      memoryMb: env.memoryMb,
      cpuSeconds: env.cpuSeconds,
      maxProcesses: env.maxProcesses,
      maxOpenFiles: env.maxOpenFiles,
    },
  } satisfies ConsoleConfig;
});
