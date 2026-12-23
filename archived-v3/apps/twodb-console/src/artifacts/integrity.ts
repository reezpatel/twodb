import { createHash, verify as verifySignature, createPublicKey } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export interface ArtifactSigner {
  keyId: string;
  publicKey: string;
}

export interface VerifiedArtifact {
  root: string;
  digest: string;
  signature?: { keyId: string; algorithm: "ed25519" };
}

export function signableArtifactDigest(digest: string): Buffer {
  return Buffer.from(`twodb-plugin-artifact-v1\n${digest}`, "utf8");
}

export function verifyArtifactSignature(input: {
  digest: string;
  signature: string;
  signers: readonly ArtifactSigner[];
  keyId?: string;
  required: boolean;
}): { keyId: string; algorithm: "ed25519" } | undefined {
  if (!input.signature) {
    if (input.required) throw new Error("An Ed25519 artifact signature is required");
    return undefined;
  }
  if (!input.signers.length) throw new Error("No trusted artifact signing keys are configured");
  const signature = Buffer.from(input.signature.replace(/^ed25519:/, ""), "base64");
  if (signature.length !== 64) throw new Error("Invalid Ed25519 signature encoding");
  for (const signer of input.signers) {
    if (input.keyId && signer.keyId !== input.keyId) continue;
    const publicKey = Buffer.from(signer.publicKey, "base64");
    if (publicKey.length !== 32) throw new Error("Invalid Ed25519 public key encoding");
    if (
      verifySignature(
        null,
        signableArtifactDigest(input.digest),
        createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicKey]), format: "der", type: "spki" }),
        signature,
      )
    ) {
      return { keyId: signer.keyId, algorithm: "ed25519" };
    }
  }
  throw new Error(input.keyId ? `Artifact is not signed by required key ${input.keyId}` : "Artifact signature is not trusted");
}

async function walk(root: string, directory = root): Promise<string[]> {
  const files: string[] = [];
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (!relative.startsWith("node_modules/") || relative.includes("..")) throw new Error(`Artifact contains a symbolic link: ${relative}`);
      const real = await fs.realpath(absolute);
      if (
        !real.includes(`${path.sep}node_modules${path.sep}`) &&
        !real.includes(`${path.sep}core${path.sep}`) &&
        !real.includes(`${path.sep}plugins${path.sep}`)
      )
        throw new Error(`Dependency symlink escapes its package store: ${relative}`);
      const stat = await fs.stat(real);
      if (stat.isDirectory()) files.push(...(await walk(real, real).then((nested) => nested.map((file) => `${relative}/${file}`))));
      else if (stat.isFile()) files.push(relative);
      continue;
    }
    if (entry.isDirectory()) files.push(...(await walk(root, absolute)));
    else if (entry.isFile()) files.push(path.relative(root, absolute).split(path.sep).join("/"));
    else throw new Error(`Artifact contains an unsupported file type: ${path.relative(root, absolute)}`);
  }
  return files;
}

/** Deterministic package digest: path length/path/content length/content for every regular file. */
export async function digestArtifact(root: string): Promise<string> {
  const hash = createHash("sha256").update("twodb-plugin-package-v1\0");
  for (const relative of (await walk(root)).filter((file) => file !== "twodb-plugin.signature.json")) {
    const name = Buffer.from(relative);
    const content = await fs.readFile(path.join(root, relative));
    hash.update(String(name.length).padStart(8, "0")).update(name);
    hash.update(String(content.length).padStart(16, "0")).update(content);
  }
  return hash.digest("hex");
}

export async function stageArtifact(root: string, artifactRoot: string): Promise<VerifiedArtifact> {
  const resolvedRoot = await fs.realpath(root);
  await fs.mkdir(artifactRoot, { recursive: true, mode: 0o700 });
  const materialized = await fs.mkdtemp(path.join(artifactRoot, ".materialized-"));
  await materializeCopy(resolvedRoot, materialized);
  const digest = await digestArtifact(materialized);
  const destination = path.join(artifactRoot, digest);
  if (!(await fs.stat(destination).catch(() => null))) await fs.rename(materialized, destination);
  else await removeArtifact(materialized);
  if ((await digestArtifact(destination)) !== digest) throw new Error("Staged artifact digest mismatch");
  await chmodReadOnly(destination);
  return { root: destination, digest };
}

async function chmodReadOnly(directory: string): Promise<void> {
  await fs.chmod(directory, 0o500);
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await chmodReadOnly(target);
    else await fs.chmod(target, 0o400);
  }
}

export async function removeArtifact(root: string): Promise<void> {
  async function writable(directory: string) {
    await fs.chmod(directory, 0o700);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await writable(target);
      else await fs.chmod(target, 0o600);
    }
  }
  await writable(root);
  await fs.rm(root, { recursive: true, force: true });
}

export async function copyArtifactDirectory(source: string, destination: string): Promise<void> {
  await fs.cp(source, destination, { recursive: true, force: false, errorOnExist: true, dereference: false });
}

async function materializeCopy(source: string, destination: string): Promise<void> {
  await fs.mkdir(destination, { recursive: true, mode: 0o700 });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.name === ".git") continue;
    if (entry.isSymbolicLink()) {
      const real = await fs.realpath(from);
      if (
        !real.includes(`${path.sep}node_modules${path.sep}`) &&
        !real.includes(`${path.sep}core${path.sep}`) &&
        !real.includes(`${path.sep}plugins${path.sep}`)
      )
        throw new Error("Artifact symlink is not a package dependency");
      await materializeCopy(real, to);
    } else if (entry.isDirectory()) await materializeCopy(from, to);
    else await fs.copyFile(from, to, fs.constants.COPYFILE_FICLONE);
  }
}
