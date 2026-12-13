import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Guards the append-only contract of @effect/sql migrations.
 *
 * `Migrator` records applied migrations by sequential `migration_id`, not by
 * name. Inserting a migration ahead of an existing one, or renaming a key so
 * that an id's name changes, makes every deployed database silently SKIP the
 * shifted migration (the id is already marked applied). Decode incident:
 * `0005_session_activity` was never applied because `drop_mcp_server` had
 * already claimed id 5 -> `column "last_user_at" does not exist` at runtime.
 *
 * Two checks per plugins/* /​src/server/migrations.ts:
 *   1. within-file: keys are `<seq>_<name>` with a strictly increasing seq.
 *   2. vs the previous release (--base): every id that existed keeps the SAME
 *      name and no key is removed; new keys must have a seq greater than any
 *      existing one. Skipped without --base.
 */

const KEY_RE = /"(\d+)_([A-Za-z0-9_]+)"\s*:/g;

/** Parse `NNNN_name` keys, in declaration order, from a migrations source file. */
export function parseMigrationKeys(source) {
  const keys = [];
  let match;
  KEY_RE.lastIndex = 0;
  while ((match = KEY_RE.exec(source)) !== null) {
    keys.push({ seq: Number(match[1]), name: match[2], key: `${match[1]}_${match[2]}` });
  }
  return keys;
}

async function gitShow(ref, file) {
  try {
    const { stdout } = await exec("git", ["show", `${ref}:${file}`], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch {
    return undefined; // file did not exist at ref (new plugin/migrations)
  }
}

async function migrationFiles() {
  const dir = path.join(root, "plugins");
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(dir, entry.name, "src/server/migrations.ts");
    try {
      await readFile(file, "utf8");
      out.push(path.relative(root, file).split(path.sep).join("/"));
    } catch {
      /* plugin has no migrations.ts */
    }
  }
  return out.sort();
}

/** within-file monotonic check; returns error strings. */
export function checkMonotonic(file, keys) {
  const errors = [];
  let prev = -1;
  for (const { seq, key } of keys) {
    if (seq <= prev) errors.push(`${file}: "${key}" is not in increasing order (seq ${seq} after ${prev})`);
    prev = seq;
  }
  return errors;
}

/** append-only check against the previous release's keys; returns error strings. */
export function checkAppendOnly(file, prev, next) {
  const errors = [];
  const prevBySeq = new Map(prev.map((k) => [k.seq, k.name]));
  const nextSeqs = new Set(next.map((k) => k.seq));
  const maxPrev = prev.reduce((m, k) => Math.max(m, k.seq), -1);
  for (const p of prev) {
    if (!nextSeqs.has(p.seq)) errors.push(`${file}: migration "${p.key}" was removed/renumbered (id ${p.seq} existed in the previous release)`);
  }
  for (const n of next) {
    const priorName = prevBySeq.get(n.seq);
    if (priorName !== undefined && priorName !== n.name) {
      errors.push(`${file}: migration id ${n.seq} changed name "${priorName}" -> "${n.name}" (ids are immutable; append a new id instead)`);
    }
    if (priorName === undefined && n.seq <= maxPrev) {
      errors.push(`${file}: new migration "${n.key}" has id ${n.seq} <= existing max id ${maxPrev} (inserting ahead makes deployed DBs skip it; use id ${maxPrev + 1})`);
    }
  }
  return errors;
}

async function main() {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf("--base");
  const base = baseIdx >= 0 ? args[baseIdx + 1] : undefined;

  const errors = [];
  const files = await migrationFiles();
  for (const file of files) {
    const source = await readFile(path.join(root, file), "utf8");
    const next = parseMigrationKeys(source);
    errors.push(...checkMonotonic(file, next));

    if (base) {
      const prevSource = await gitShow(base, file);
      if (prevSource !== undefined) errors.push(...checkAppendOnly(file, parseMigrationKeys(prevSource), next));
    }
  }

  if (errors.length) {
    console.error("Migration ordering violations (see tools/check-migrations.mjs):");
    for (const e of errors) console.error(`  ${e}`);
    process.exitCode = 1;
  } else {
    console.log(`Migration keys OK across ${files.length} plugin(s)${base ? ` vs ${base}` : ""}.`);
  }
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) await main();

