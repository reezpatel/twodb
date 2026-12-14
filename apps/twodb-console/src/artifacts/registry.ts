import { createHash } from "node:crypto";
import semver from "semver";
import { parseRemoteSource } from "./remote.js";
import type { ConsoleConfig } from "../config.js";

export type PackageRegistry = {
  /** Return the current latest stable version, independent of a source's optional pin. */
  latest(source: string): Promise<string | null>;
};

export function npmPackageRegistry(config: ConsoleConfig): PackageRegistry {
  return {
    latest: async (source) => {
      const target = upgradeableSource(source);
      if (!target) return null;
      if (target.kind === "npm") {
        const registry = config.plugins.npmRegistry.replace(/\/$/, "");
        const body = await registryJson({ url: `${registry}/${target.packageName.replace("/", "%2f")}`, token: config.plugins.githubToken });
        const release = body?.["dist-tags"]?.latest;
        if (!validRelease(release)) throw new Error("npm registry has no valid latest release");
        if (body?.versions?.[release]?.deprecated) throw new Error(`Latest release ${release} is deprecated`);
        return release;
      }
      const token = await registryJson({
        url: `https://ghcr.io/token?service=ghcr.io&scope=${encodeURIComponent(`repository:${target.packageName}:pull`)}`,
        token: config.plugins.githubToken,
        authorization: "basic",
      });
      if (typeof token?.token !== "string" || !token.token) throw new Error("GHCR returned no pull token");
      const labelled = await ociLatestVersion(target.packageName, token.token);
      if (labelled) return labelled;
      const body = await registryJson({ url: `https://ghcr.io/v2/${target.packageName}/tags/list?n=1000`, token: token.token });
      if (!Array.isArray(body?.tags)) throw new Error("GHCR returned no package tags");
      // Release CI always moves latest and publishes its exact version together. Existing images have no OCI version
      // label; the installer subsequently verifies the selected image and its contents before activation.
      const releases = body.tags
        .filter(validRelease)
        .filter((tag: string) => semver.prerelease(tag) === null)
        .sort(semver.rcompare);
      return releases[0] ?? null;
    },
  };
}

/** Local paths and commit-pinned GitHub sources deliberately do not have a registry upgrade target. */
export function upgradeableSource(source: string): { source: string; kind: "npm" | "oci"; packageName: string } | null {
  try {
    const parsed = parseRemoteSource(source);
    if (parsed.kind === "npm") return { source: parsed.canonical, kind: "npm", packageName: parsed.name! };
    if (parsed.kind === "oci") return { source: `oci:ghcr.io/${parsed.repository}:${parsed.tag}`, kind: "oci", packageName: parsed.repository! };
    return null;
  } catch {
    return null;
  }
}

async function registryFetch(url: string, bearer: string, accept = "application/json", redirect: RequestRedirect = "error"): Promise<Response> {
  return fetch(url, {
    headers: { accept, "user-agent": "twodb-console-plugin-upgrades/1", authorization: `Bearer ${bearer}` },
    redirect,
    signal: AbortSignal.timeout(15_000),
  });
}

/** Read only the tiny image config, never the plugin layer. GHCR redirects config blobs to an unsigned public CDN. */
async function ociLatestVersion(repository: string, bearer: string): Promise<string | null> {
  const accept = [
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
  ].join(", ");
  const manifestOf = async (reference: string) => {
    const response = await registryFetch(`https://ghcr.io/v2/${repository}/manifests/${encodeURIComponent(reference)}`, bearer, accept);
    if (!response.ok) throw new Error(`GHCR manifest request failed with HTTP ${response.status}`);
    return (await response.json()) as any;
  };
  let manifest = await manifestOf("latest");
  if (Array.isArray(manifest.manifests)) {
    const entry =
      manifest.manifests.find((item: any) => item?.platform?.os !== "unknown" && item?.platform?.architecture !== "unknown") ?? manifest.manifests[0];
    if (typeof entry?.digest !== "string") throw new Error("GHCR image index has no manifests");
    manifest = await manifestOf(entry.digest);
  }
  const digest = manifest.config?.digest;
  if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(digest)) return null;
  let response = await registryFetch(`https://ghcr.io/v2/${repository}/blobs/${digest}`, bearer, "application/octet-stream", "manual");
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location || new URL(location).protocol !== "https:") throw new Error("GHCR image config redirect is invalid");
    response = await fetch(location, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  }
  if (!response.ok) throw new Error(`GHCR image config request failed with HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 4 * 1024 * 1024) throw new Error("GHCR image config exceeds 4 MiB");
  const text = await response.text();
  if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error("GHCR image config exceeds 4 MiB");
  if (`sha256:${createHash("sha256").update(text).digest("hex")}` !== digest) throw new Error("GHCR image config digest mismatch");
  const config = JSON.parse(text);
  const labels = config.config?.Labels ?? config.config?.labels;
  const version = labels?.["org.opencontainers.image.version"] ?? labels?.["org.opencontainers.image.ref.name"];
  return validRelease(version) ? version : null;
}

function validRelease(value: unknown): value is string {
  return typeof value === "string" && semver.valid(value) !== null;
}

async function registryJson(input: { url: string; token?: string; authorization?: "bearer" | "basic" }): Promise<any> {
  const response = await fetch(input.url, {
    headers: {
      accept: "application/json",
      "user-agent": "twodb-console-plugin-upgrades/1",
      ...(input.token ? { authorization: `${input.authorization === "basic" ? "Basic" : "Bearer"} ${input.token}` } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Package registry request failed with HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 4 * 1024 * 1024) throw new Error("Package registry response exceeds 4 MiB");
  const text = await response.text();
  if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error("Package registry response exceeds 4 MiB");
  return JSON.parse(text);
}

/** Registry metadata only; no tarballs or image layers are downloaded by an upgrade check. */
export function availablePackageVersion(source: string, registry: PackageRegistry): Promise<string | null> {
  return registry.latest(source);
}

/** Strict semver ordering ensures a registry downgrade is never presented as an upgrade. */
export function isNewerPackageVersion(current: string, available: string): boolean {
  const installed = semver.valid(current);
  return installed !== null && semver.valid(available) !== null && semver.gt(available, installed);
}
