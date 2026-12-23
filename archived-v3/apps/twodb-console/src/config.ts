import * as path from "node:path";
import * as fs from "node:fs/promises";
import { Config, Effect, Redacted } from "effect";
import type { ArtifactSigner } from "./artifacts/integrity.js";

export interface ConsoleConfig {
  workDir: string;
  consoleDir: string;
  sqliteFile: string;
  domain: string;
  consoleUrl: string;
  publicScheme: "http" | "https";
  /**
   * The host that serves the console app and its API. Every other public host belongs to the installed plugin that
   * holds the catch-all claim. Defaults to `consoleUrl` (which itself defaults to the console hostname).
   */
  siteUrl: string;
  /** Optional wildcard base for built-in pages hostnames (`<slug>.<sitesDomain>`), handed to the catch-all plugin. */
  sitesDomain?: string;
  gatewayUrl: string;
  passkeyRpId: string;
  postgresAdminUrl: string;
  /**
   * Client-reachable endpoint for the same bucket (e.g. `https://s3.unpatch.io`). Only used to SIGN presigned URLs —
   * all object I/O still goes through `endpoint`. Presigned URLs sign the `host` header, so a URL signed for
   * `rustfs:9000` is rejected when fetched via the public host; this must be the host clients actually dial.
   * Defaults to `endpoint` (correct wherever clients reach storage at the same address as the console).
   */
  s3: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean; publicEndpoint: string };
  recordingStorage: { maxObjectBytes: number };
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

/** `PRE_INSTALL_PLUGIN` is an explicit comma-separated list of sources (oci:, npm:, github:, or a local path). */
export function expandPreinstallSources(input: string): string[] {
  const entries = input
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries)
    if (entry === "default" || entry === "npm-default")
      throw new Error(`PRE_INSTALL_PLUGIN no longer supports "${entry}": list sources explicitly, e.g. oci:ghcr.io/<owner>/twodb-plugin-decode`);
  return [...new Set(entries)];
}

export const loadConfig = Effect.gen(function* () {
  const env = yield* Config.all({
    workDir: Config.string("WORK_DIR").pipe(Config.withDefault("./.twodb-console")),
    domain: Config.string("DOMAIN").pipe(Config.withDefault("localhost")),
    passkeyRpId: Config.string("PASSKEY_RP_ID").pipe(Config.withDefault("")),
    consoleUrl: Config.string("CONSOLE_URL").pipe(Config.withDefault("")),
    siteUrl: Config.string("SITE_URL").pipe(Config.withDefault("")),
    sitesDomain: Config.string("SITES_DOMAIN").pipe(Config.withDefault("")),
    publicScheme: Config.literal("http", "https")("PUBLIC_SCHEME").pipe(Config.withDefault("https")),
    gatewayUrl: Config.string("TWODB_GATEWAY_PUBLIC_URL").pipe(Config.withDefault("")),
    postgresAdminUrl: Config.string("POSTGRES_ADMIN_URL").pipe(Config.withDefault("postgres://twodb:twodb@localhost:5432/twodb")),
    s3Endpoint: Config.string("S3_ENDPOINT").pipe(Config.withDefault("http://localhost:9000")),
    s3Region: Config.string("S3_REGION").pipe(Config.withDefault("us-east-1")),
    s3Bucket: Config.string("S3_BUCKET").pipe(Config.withDefault("twodb")),
    s3AccessKeyId: Config.string("S3_ACCESS_KEY_ID").pipe(Config.withDefault("twodb")),
    s3SecretAccessKey: Config.string("S3_SECRET_ACCESS_KEY").pipe(Config.withDefault("twodb-secret")),
    s3ForcePathStyle: Config.boolean("S3_FORCE_PATH_STYLE").pipe(Config.withDefault(true)),
    s3PublicEndpoint: Config.string("S3_PUBLIC_ENDPOINT").pipe(Config.withDefault("")),
    recordingMaxObjectBytes: Config.integer("RECORDING_STORAGE_MAX_BYTES").pipe(Config.withDefault(16 * 1024 * 1024 * 1024)),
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
    // Default raised to 120 s: plugin handlers that move media (presigned-upload verification, legacy
    // base64 pins) talk to object storage and regularly exceeded 30 s on large screenshots.
    invocationTimeoutMs: Config.integer("PLUGIN_INVOCATION_TIMEOUT_MS").pipe(Config.withDefault(120_000)),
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
  const consoleUrl = env.consoleUrl || `${scheme}://${local ? `localhost:${env.port}` : `console.${env.domain}`}`;
  const siteUrl = env.siteUrl || consoleUrl;
  const sitesDomain = env.sitesDomain.trim().replace(/^\.+/, "").replace(/\.+$/, "").toLowerCase() || undefined;
  for (const [name, value] of [
    ["SITE_URL", env.siteUrl],
    ["SITES_DOMAIN", sitesDomain ?? ""],
  ] as const) {
    if (!value) continue;
    let candidate = value;
    if (name === "SITE_URL") {
      try {
        candidate = new URL(value).hostname;
      } catch {
        return yield* Effect.die(new Error("SITE_URL must be an absolute http(s) URL"));
      }
    }
    if (!/^[a-z0-9.-]+$/.test(candidate) || candidate.includes("..")) return yield* Effect.die(new Error(`${name} must be a DNS hostname`));
  }
  return {
    workDir,
    consoleDir: path.join(workDir, "console"),
    sqliteFile: path.join(workDir, "console", "control-plane.sqlite"),
    domain: env.domain,
    passkeyRpId: env.passkeyRpId || env.domain,
    consoleUrl,
    publicScheme: scheme,
    siteUrl,
    sitesDomain,
    gatewayUrl: env.gatewayUrl || consoleUrl,
    postgresAdminUrl: env.postgresAdminUrl,
    s3: {
      endpoint: env.s3Endpoint,
      region: env.s3Region,
      bucket: env.s3Bucket,
      accessKeyId: env.s3AccessKeyId,
      secretAccessKey: env.s3SecretAccessKey,
      forcePathStyle: env.s3ForcePathStyle,
      publicEndpoint: (env.s3PublicEndpoint.trim() || env.s3Endpoint).replace(/\/+$/, ""),
    },
    recordingStorage: { maxObjectBytes: Math.max(0, env.recordingMaxObjectBytes) },
    port: env.port,
    host: env.host,
    authSecret: env.authSecret,
    preinstall: expandPreinstallSources(env.preinstall),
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
