import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { digestArtifact, type ArtifactSigner } from "./integrity.js";

const execute = promisify(execFile);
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
  kind: "npm" | "github";
  canonical: string;
  name?: string;
  version?: string;
  owner?: string;
  repo?: string;
  commit?: string;
} {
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
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Remote artifact request failed with HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 256 * 1024 * 1024) throw new Error("Remote artifact exceeds 256 MiB");
  const buffer = Buffer.from(await response.arrayBuffer());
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

export async function fetchRemoteArtifact(source: string, options: RemoteFetchOptions): Promise<RemoteFetchResult> {
  const parsed = parseRemoteSource(source);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-plugin-download-"));
  try {
    if (parsed.kind === "npm") {
      const registry = options.npmRegistry.replace(/\/$/, "");
      // GitHub Packages supports the package document, but returns HTTP 405
      // for both /<name>/<version> and /<name>/latest.
      const metadataUrl = `${registry}/${parsed.name!.replace("/", "%2f")}`;
      const metadataResponse = await fetch(metadataUrl, {
        headers: { accept: "application/json", ...(options.npmToken ? { authorization: `Bearer ${options.npmToken}` } : {}) },
        signal: AbortSignal.timeout(30_000),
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
