import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Effect } from "effect";
import { decodePluginManifest, PluginManifest } from "@twodb/plugin-protocol";
import { stageArtifact, verifyArtifactSignature, digestArtifact, type ArtifactSigner } from "../artifacts/integrity.js";
import { fetchRemoteArtifact } from "../artifacts/remote.js";
import type { ConsoleConfig } from "../config.js";

export interface ResolvedPlugin {
  root: string;
  digest: string;
  manifest: PluginManifest;
  entry: string;
  uiEntry?: string;
  stylesEntry?: string;
  iconEntry?: string;
  source: string;
  signatureKeyId: string | null;
  provenance: Record<string, unknown>;
}

export async function safePackagePath(root: string, input: string): Promise<string> {
  const rootPath = await fs.realpath(path.resolve(root));
  const target = path.resolve(rootPath, input);
  if (target !== rootPath && !target.startsWith(rootPath + path.sep)) throw new Error("plugin entry escapes package");
  const realTarget = await fs.realpath(target);
  if (realTarget !== rootPath && !realTarget.startsWith(rootPath + path.sep)) throw new Error("plugin entry symlink escapes package");
  return realTarget;
}

async function inspect(root: string): Promise<Omit<ResolvedPlugin, "root" | "source" | "digest" | "signatureKeyId" | "provenance">> {
  const raw = await fs.readFile(path.join(root, "plugin.json"), "utf8");
  const manifest = await Effect.runPromise(decodePluginManifest(JSON.parse(raw)));
  const entry = await safePackagePath(root, manifest.protocol.entry);
  const uiEntry = manifest.ui ? await safePackagePath(root, manifest.ui.entry) : undefined;
  const stylesEntry = manifest.ui?.styles ? await safePackagePath(root, manifest.ui.styles) : undefined;
  const iconEntry = manifest.ui?.icon ? await safePackagePath(root, manifest.ui.icon) : undefined;
  return { manifest, entry, uiEntry, stylesEntry, iconEntry };
}

async function signature(root: string, digest: string, config: ConsoleConfig): Promise<string | null> {
  const file = path.join(root, "twodb-plugin.signature.json");
  if (!(await fs.stat(file).catch(() => null)))
    return verifyArtifactSignature({ digest, signature: "", signers: config.plugins.signers, required: config.plugins.requireSignatures })?.keyId ?? null;
  const document = JSON.parse(await fs.readFile(file, "utf8")) as any;
  if (
    document.version !== 1 ||
    document.algorithm !== "ed25519" ||
    document.digest !== digest ||
    typeof document.signature !== "string" ||
    typeof document.keyId !== "string"
  )
    throw new Error("Invalid detached plugin signature document");
  return verifyArtifactSignature({ digest, signature: document.signature, keyId: document.keyId, signers: config.plugins.signers, required: true })!.keyId;
}

export async function resolveInstalledArtifact(root: string): Promise<ResolvedPlugin> {
  const inspected = await inspect(root);
  const { digestArtifact } = await import("../artifacts/integrity.js");
  const digest = await digestArtifact(root);
  const metadata = JSON.parse(await fs.readFile(path.join(root, ".twodb-artifact.json"), "utf8"));
  if (path.basename(root) !== digest) throw new Error("Immutable artifact content has changed");
  return { ...inspected, root, source: metadata.source, digest, signatureKeyId: metadata.signatureKeyId ?? null, provenance: metadata.provenance ?? {} };
}

export async function resolvePluginSource(source: string, config: ConsoleConfig): Promise<ResolvedPlugin> {
  const artifactStore = path.join(config.workDir, "artifacts");
  const remote = source.startsWith("npm:") || source.startsWith("oci:") || source.startsWith("github:") || source.startsWith("https://github.com/");
  let fetched: Awaited<ReturnType<typeof fetchRemoteArtifact>> | undefined;
  try {
    const root = remote
      ? (fetched = await fetchRemoteArtifact(source, {
          signers: config.plugins.signers,
          requireSignature: config.plugins.requireSignatures,
          githubToken: config.plugins.githubToken,
          npmRegistry: config.plugins.npmRegistry,
          npmToken: config.plugins.githubToken,
          githubArchiveBaseUrl: process.env.TWODB_TEST_GITHUB_ARCHIVE_BASE_URL,
        })).root
      : await fs.realpath(path.resolve(source));
    await inspect(root);
    // Materialize dependency links once, before signing/staging. The signed
    // package and executed read-only package therefore contain identical bytes.
    const stagingRoot = path.join(config.workDir, ".staging");
    await fs.mkdir(stagingRoot, { recursive: true, mode: 0o700 });
    const temp = await fs.mkdtemp(path.join(stagingRoot, "package-"));
    const packaged = path.join(temp, "package");
    await fs.cp(root, packaged, { recursive: true, dereference: true, force: false, errorOnExist: true });
    const digest = await digestArtifact(packaged);
    const signatureKeyId = await signature(packaged, digest, config);
    const canonicalSource = fetched?.source ?? path.resolve(source);
    const provenance = fetched?.provenance ?? { kind: "local" };
    await fs.writeFile(
      path.join(packaged, ".twodb-artifact.json"),
      JSON.stringify({ source: canonicalSource, signatureKeyId, provenance, signedDigest: digest }),
    );
    const staged = await stageArtifact(packaged, artifactStore);
    await fs.rm(temp, { recursive: true, force: true });
    return resolveInstalledArtifact(staged.root);
  } finally {
    await fetched?.release();
  }
}

export async function preparePluginDirectories(workDir: string, pluginId: string) {
  const root = path.join(workDir, "plugins", pluginId);
  await fs.mkdir(path.join(root, "data"), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(root, "tmp"), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(root, "socket"), { recursive: true, mode: 0o700 });
  return {
    root,
    dataDir: path.join(root, "data"),
    tempDir: path.join(root, "tmp"),
    socketPath: path.join(root, "socket", "plugin.sock"),
    hostSocketPath: path.join(workDir, "console", "bridge", `${pluginId}.sock`),
  };
}
