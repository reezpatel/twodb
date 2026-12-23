import * as fs from "node:fs/promises";
import * as path from "node:path";
import { removeArtifact } from "../src/artifacts/integrity.js";

export async function cleanupTestWorkDir(workDir: string) {
  for (const entry of await fs.readdir(path.join(workDir, "artifacts")).catch(() => [] as string[])) {
    if (/^[a-f0-9]{64}$/.test(entry)) await removeArtifact(path.join(workDir, "artifacts", entry));
  }
  await fs.rm(workDir, { recursive: true, force: true });
}
