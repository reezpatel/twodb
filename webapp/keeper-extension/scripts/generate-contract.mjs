import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const source = await readFile(new URL("../keeper-ui/src/api/keeper.ts", root), "utf8");
const types = source
  .replace('// Written by `twodb types`. Do not edit.\n', '')
  .replace('import type { Id } from "./client.ts";\n\n', '')
  .replace("export interface Methods", "export interface KeeperMethods")
  .replace("export interface Tables", "export interface KeeperTables")
  .replace(/Id<"([^"]+)">/g, (_, name) => `KeeperId<"${name.replace(/Row$/, "")}">`);
const header = `// Written by scripts/generate-contract.mjs from \`twodb types\` output. Do not edit.
export type KeeperId<T extends string> = string & { readonly __keeper_id?: T };
export type Timestamp = number;
export type NodeKind = "folder" | "bookmark";
export type Operation = "create" | "update" | "move" | "remove" | "restore" | "snapshot";
export type OperationState = "applied" | "duplicate" | "conflict" | "rejected";
export type IssueChoice = "keep_keeper" | "keep_chrome" | "keep_both" | "retry" | "dismiss";
export type KeeperMethodName = keyof KeeperMethods;
export type KeeperParams<M extends KeeperMethodName> = KeeperMethods[M]["params"];
export type KeeperResult<M extends KeeperMethodName> = KeeperMethods[M]["result"];
export const LIMITS = { syncChanges: 200, syncBytes: 1024 * 1024, searchCount: 50, title: 2048, note: 20_000, tags: 50 } as const;

`;
const output = new URL("src/api/keeper.generated.ts", root);
await writeFile(output, header + types);
console.log(`Wrote ${fileURLToPath(output)}`);
