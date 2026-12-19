import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { digestArtifact, type ArtifactSigner } from "./integrity.js";

const execute = promisify(execFile);
const REMOTE_REQUEST_TIMEOUT_MS = 30_000;
/** GHCR's blob CDN can throttle small public artifacts to a few KiB/s. Permit slow
 * downloads, but keep an idle socket timeout so a dead connection cannot hang forever. */
export const REMOTE_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const REMOTE_IDLE_TIMEOUT_MS = 30_000;

function timeoutSignal(milliseconds: number): AbortSignal {
  return AbortSignal.timeout(milliseconds);
}

export async function readRemoteBody(response: Response, idleTimeoutMs = REMOTE_IDLE_TIMEOUT_MS): Promise<Buffer> {
  if (!response.body) return Buffer.from(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: NodeJS.Timeout | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void reader.cancel("Artifact download made no progress").catch(() => undefined);
      reject(new Error(`Artifact download timed out after ${Math.round(idleTimeoutMs / 1000)} seconds without progress`));
    }, idleTimeoutMs);
  });
  const heartbeat = () => {
    timer?.refresh();
  };
  try {
    const read = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        heartbeat();
        size += value.byteLength;
        if (size > 256 * 1024 * 1024) throw new Error("Remote artifact exceeds 256 MiB");
        chunks.push(value);
      }
    })();
    await Promise.race([read, stalled]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  return Buffer.concat(chunks, size);
}
export interface RemoteFetchResult {
  root: string;
  release(): Promise<void>;
  digest: string;
  source: string;
  signerKeyId?: string;
  provenance: Record<string, unknown>;
}
export interface RemoteFetchOptions {
  signers: readonly ArtifactSigner[];
  requireSignature: boolean;
  githubToken?: string;
  npmRegistry: string;
  npmToken?: string;
  githubArchiveBaseUrl?: string;
}

export function parseRemoteSource(source: string): {
  kind: "npm" | "github" | "oci";
  canonical: string;
  name?: string;
  version?: string;
  owner?: string;
  repo?: string;
  commit?: string;
  repository?: string;
  tag?: string;
} {
  if (source.startsWith("oci:")) {
    // oci:ghcr.io/<owner>/<image>[:<tag>] — public GHCR images only (anonymous pull token).
    const match = /^oci:ghcr\.io\/([a-z0-9][a-z0-9-_.]*(?:\/[a-z0-9][a-z0-9-_.]*)+)(?::([A-Za-z0-9_][A-Za-z0-9_.-]{0,127}))?$/.exec(source);
    if (!match) throw new Error("OCI source must use oci:ghcr.io/<owner>/<image>[:<tag>]");
    return { kind: "oci", canonical: source, repository: match[1], tag: match[2] ?? "latest" };
  }
  if (source.startsWith("npm:")) {
    const match =
      /^npm:(@(?:[a-z0-9-~][a-z0-9-._~]*\/)[a-z0-9-~][a-z0-9-._~]*|[a-z0-9-~][a-z0-9-._~]*)(?:@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?|latest))?$/.exec(
        source,
      );
    if (!match) throw new Error("npm source must use npm:<package>, npm:<package>@latest, or npm:<package>@<x.y.z>");
    const version = match[2] ?? "latest";
    return { kind: "npm", canonical: version === "latest" ? `npm:${match[1]}@latest` : source, name: match[1], version };
  }
  const match = /^(?:github:|https:\/\/github\.com\/)([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?(?:@|\/tree\/)([a-f0-9]{40})$/.exec(source);
  if (!match) throw new Error("GitHub source must pin a full 40-character commit SHA: github:<owner>/<repo>@<commit>");
  return { kind: "github", canonical: `github:${match[1]}/${match[2]}@${match[3]}`, owner: match[1], repo: match[2], commit: match[3] };
}

async function fetchBuffer(url: string, token?: string): Promise<Buffer> {
  const response = await fetch(url, {
    headers: {
      "user-agent": "twodb-console-plugin-installer/1",
      accept: "application/octet-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    redirect: "error",
    signal: timeoutSignal(REMOTE_DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Remote artifact request failed with HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 256 * 1024 * 1024) throw new Error("Remote artifact exceeds 256 MiB");
  const buffer = await readRemoteBody(response);
  if (buffer.length > 256 * 1024 * 1024) throw new Error("Remote artifact exceeds 256 MiB");
  return buffer;
}

async function extract(source: Buffer, directory: string, npm: boolean): Promise<void> {
  const archive = path.join(directory, npm ? "package.tgz" : "source.tar.gz");
  await fs.writeFile(archive, source, { mode: 0o600 });
  const listing = await execute("tar", ["-tzf", archive], { maxBuffer: 8 * 1024 * 1024 });
  const files = listing.stdout.split("\n").filter(Boolean);
  if (files.length > 20_000) throw new Error("Remote artifact contains too many files");
  for (const file of files) {
    if (!file || path.isAbsolute(file) || file.split("/").includes("..") || file.includes("\0")) throw new Error("Remote artifact contains an unsafe path");
  }
  await execute("tar", ["-xzf", archive, "--no-same-owner", "--no-same-permissions", "--no-overwrite-dir"], { cwd: directory, maxBuffer: 1024 * 1024 });
  await fs.rm(archive, { force: true });
}

const OCI_MANIFEST_ACCEPT = [
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
].join(", ");

/** Pulls a single-layer plugin image from GHCR: manifest by tag → layer blob, verified against its sha256 digest. */
async function fetchOciLayer(repository: string, tag: string, githubToken?: string): Promise<{ archive: Buffer; manifestDigest: string; layerDigest: string }> {
  const { createHash } = await import("node:crypto");
  const tokenResponse = await fetch(`https://ghcr.io/token?service=ghcr.io&scope=${encodeURIComponent(`repository:${repository}:pull`)}`, {
    headers: githubToken ? { authorization: `Basic ${Buffer.from(`token:${githubToken}`).toString("base64")}` } : {},
    signal: timeoutSignal(REMOTE_REQUEST_TIMEOUT_MS),
  });
  if (!tokenResponse.ok) throw new Error(`GHCR token request for ${repository} failed with HTTP ${tokenResponse.status}`);
  const bearer = ((await tokenResponse.json()) as { token?: string }).token;
  if (!bearer) throw new Error("GHCR returned no pull token");
  const get = (pathname: string, accept: string) =>
    fetch(`https://ghcr.io/v2/${repository}/${pathname}`, {
      headers: { authorization: `Bearer ${bearer}`, accept },
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
  const manifestOf = async (reference: string) => {
    const response = await get(`manifests/${reference}`, OCI_MANIFEST_ACCEPT);
    if (!response.ok)
      throw new Error(
        `GHCR manifest ${repository}:${reference} failed with HTTP ${response.status}${response.status === 401 || response.status === 404 ? " (is the package public?)" : ""}`,
      );
    const text = await response.text();
    return { json: JSON.parse(text) as any, digest: `sha256:${createHash("sha256").update(text).digest("hex")}` };
  };
  let manifest = await manifestOf(tag);
  if (Array.isArray(manifest.json.manifests)) {
    const entry =
      manifest.json.manifests.find((m: any) => m.platform?.os !== "unknown" && m.platform?.architecture !== "unknown") ?? manifest.json.manifests[0];
    if (!entry?.digest) throw new Error("OCI index has no manifests");
    manifest = await manifestOf(entry.digest);
  }
  const layers = manifest.json.layers as Array<{ digest?: string; mediaType?: string; size?: number }> | undefined;
  if (!layers || layers.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(layers[0]!.digest ?? "")) throw new Error("plugin image must contain exactly one layer");
  if (!/gzip/.test(layers[0]!.mediaType ?? "")) throw new Error("plugin image layer must be gzip-compressed");
  if ((layers[0]!.size ?? 0) > 256 * 1024 * 1024) throw new Error("Remote artifact exceeds 256 MiB");
  const layerDigest = layers[0]!.digest!;
  let blob = await get(`blobs/${layerDigest}`, "application/octet-stream");
  // GHCR serves blobs from a signed CDN URL; follow it without forwarding the registry credential.
  if (blob.status >= 300 && blob.status < 400) {
    const location = blob.headers.get("location");
    if (!location || new URL(location).protocol !== "https:") throw new Error("GHCR blob redirect is invalid");
    blob = await fetch(location, { redirect: "error", signal: timeoutSignal(REMOTE_DOWNLOAD_TIMEOUT_MS) });
  }
  if (!blob.ok) throw new Error(`GHCR blob request failed with HTTP ${blob.status}`);
  const archive = await readRemoteBody(blob);
  if (`sha256:${createHash("sha256").update(archive).digest("hex")}` !== layerDigest) throw new Error("OCI layer digest mismatch");
  return { archive, manifestDigest: manifest.digest, layerDigest };
}

export async function fetchRemoteArtifact(source: string, options: RemoteFetchOptions): Promise<RemoteFetchResult> {
  const parsed = parseRemoteSource(source);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-plugin-download-"));
  try {
    if (parsed.kind === "oci") {
      const { archive, manifestDigest, layerDigest } = await fetchOciLayer(parsed.repository!, parsed.tag!, options.githubToken);
      await extract(archive, directory, true); // the layer holds the package under package/
      const root = path.join(directory, "package");
      return {
        root,
        release: () => fs.rm(directory, { recursive: true, force: true }),
        digest: await digestArtifact(root),
        source: parsed.canonical,
        provenance: { kind: "oci", repository: parsed.repository, tag: parsed.tag, manifestDigest, layerDigest },
      };
    }
    if (parsed.kind === "npm") {
      const registry = options.npmRegistry.replace(/\/$/, "");
      // GitHub Packages supports the package document, but returns HTTP 405
      // for both /<name>/<version> and /<name>/latest.
      const metadataUrl = `${registry}/${parsed.name!.replace("/", "%2f")}`;
      const metadataResponse = await fetch(metadataUrl, {
        headers: { accept: "application/json", ...(options.npmToken ? { authorization: `Bearer ${options.npmToken}` } : {}) },
        signal: timeoutSignal(REMOTE_REQUEST_TIMEOUT_MS),
      });
      if (!metadataResponse.ok) {
        const responseBody = (await metadataResponse.text()).slice(0, 300);
        throw new Error(
          `npm metadata request for ${parsed.name} (${parsed.version}) failed with HTTP ${metadataResponse.status}: ${metadataUrl}${responseBody ? ` — ${responseBody}` : ""}`,
        );
      }
      const packument = (await metadataResponse.json()) as any;
      const resolvedVersion = parsed.version === "latest" ? packument["dist-tags"]?.latest : parsed.version;
      if (typeof resolvedVersion !== "string" || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(resolvedVersion))
        throw new Error(`npm package has no valid ${parsed.version} release`);
      const metadata = packument.versions?.[resolvedVersion];
      if (!metadata || metadata.name !== parsed.name || metadata.version !== resolvedVersion)
        throw new Error(`npm registry metadata is missing ${parsed.name}@${resolvedVersion}`);
      if (!metadata.dist?.tarball || typeof metadata.dist.tarball !== "string") throw new Error("npm package has no tarball");
      if (metadata.deprecated) throw new Error(`npm package version is deprecated: ${metadata.deprecated}`);
      const tarballUrl = new URL(metadata.dist.tarball);
      if (tarballUrl.protocol !== "https:" && tarballUrl.hostname !== "localhost" && tarballUrl.hostname !== "127.0.0.1")
        throw new Error("npm tarball must use HTTPS");
      const archive = await fetchBuffer(tarballUrl.href, options.npmToken);
      await extract(archive, directory, true);
      const root = path.join(directory, "package");
      const digest = await digestArtifact(root);
      if (!metadata.dist.integrity || !metadata.dist.integrity.startsWith("sha512-")) throw new Error("npm registry must provide SHA-512 integrity");
      if (metadata.dist.integrity) {
        const { createHash } = await import("node:crypto");
        const actual = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
        if (metadata.dist.integrity !== actual) throw new Error("npm registry integrity mismatch");
      }
      return {
        root,
        release: () => fs.rm(directory, { recursive: true, force: true }),
        digest,
        source: parsed.canonical,
        provenance: {
          kind: "npm",
          name: parsed.name,
          version: resolvedVersion,
          requestedVersion: parsed.version,
          registry,
          integrity: metadata.dist.integrity ?? null,
          attestations: metadata.dist.attestations?.url ?? null,
        },
      };
    }
    const url = `${options.githubArchiveBaseUrl ?? "https://codeload.github.com"}/${parsed.owner}/${parsed.repo}/tar.gz/${parsed.commit}`;
    await extract(await fetchBuffer(url, options.githubToken), directory, false);
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const roots = entries.filter((entry) => entry.isDirectory());
    if (roots.length !== 1) throw new Error("GitHub archive has an unexpected layout");
    const root = path.join(directory, roots[0].name);
    return {
      root,
      release: () => fs.rm(directory, { recursive: true, force: true }),
      digest: await digestArtifact(root),
      source: parsed.canonical,
      provenance: { kind: "github", owner: parsed.owner, repo: parsed.repo, commit: parsed.commit },
    };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}
