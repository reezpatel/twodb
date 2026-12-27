#!/usr/bin/env node
/** Semantic typography lint. Errors by default; `--warn` is an explicit opt-in.
 *
 * pnpm lint:typography
 * node blocks/scripts/lint-typography.mjs webapp/keeper-ui/src
 * node blocks/scripts/lint-typography.mjs --warn blocks/src
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const warnOnly = args.includes("--warn");
const verbose = args.includes("--verbose");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const roots = args.filter((arg) => !arg.startsWith("--"));
const targets = roots.length ? roots.map((path) => resolve(path)) : [resolve(root, "blocks/src"), resolve(root, "blocks/docs/src"), resolve(root, "blocks/particles")];
const semanticElements = new Set(["p", "span", "small", "strong", "code", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "label", "dt", "dd", "figcaption", "th", "td"]);
const fontSize = /^(?:(?:\[[^\]]+\]|[a-z-]+):)*text-(?:xs|sm|base|lg|xl|[2-9]xl|\[[^\]]+\])$/;
const fontWeight = /^(?:(?:\[[^\]]+\]|[a-z-]+):)*font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[[^\]]+\])$/;
const fontColor = /^(?:(?:\[[^\]]+\]|[a-z-]+):)*text-(?:ink|ink-muted|muted-foreground|paper|primary|primary-foreground|secondary-foreground|card-foreground|popover-foreground|success|success-foreground|destructive|destructive-foreground|warning|warning-foreground|info|info-foreground|disabled-foreground|ion-deep|current|white|black)(?:\/\S+)?$/;
const typographyClass = /(?:^|\s)typ-[a-z0-9-]+(?:\s|$)/;
const textSource = await readFile(resolve(root, "blocks/src/text.tsx"), "utf8");
const textRoles = textSource.match(/TEXT_ROLES\s*=\s*\[([\s\S]*?)\] as const/)?.[1] ?? "";
const documentedTypography = new Set([...textRoles.matchAll(/"([a-z0-9-]+)"/g)].map((match) => `typ-${match[1]}`));
if (!documentedTypography.size) throw new Error("Cannot read documented TextRole definitions");

async function filesIn(path) {
  const result = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (["node_modules", "dist", ".git", "target"].includes(entry.name)) continue;
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) result.push(...await filesIn(child));
    else if (/\.(?:tsx|jsx)$/.test(entry.name)) result.push(child);
  }
  return result;
}
const lineOf = (source, offset) => source.slice(0, offset).split("\n").length;
const warnings = [];
function warn(file, line, message) { warnings.push({ file, line, message }); }

for (const target of targets) {
  let files;
  try { files = await filesIn(target); } catch { console.warn(`[typography] Cannot read ${target}`); continue; }
  for (const file of files) {
    const source = await readFile(file, "utf8");
    const name = relative(root, file);
    // Lexical checks cover CVA objects and JSX without adding a parser/runtime
    // dependency to every application. The semantic CSS remains the source of truth.
    for (const match of source.matchAll(/(?:"([^"\n]*)"|'([^'\n]*)')/g)) {
      const value = match[1] ?? match[2] ?? "";
      for (const token of value.trim().split(/\s+/)) {
        const role = token.match(/typ-[a-z0-9-]+/)?.[0];
        if (role && !documentedTypography.has(role)) warn(name, lineOf(source, match.index), `undocumented typography role "${role}"`);
        if (!fontSize.test(token) && !fontWeight.test(token) && !fontColor.test(token)) continue;
        // Foreground colors that only color SVGs are allowed. If the element
        // also has a font-size/weight it is still reported by those checks.
        if (fontColor.test(token) && /(?:\b(?:size|h|w)-\[[^\]]+\]|\bsize-(?:\d+|\[[^\]]+\])|\[.*_svg.*\])/.test(value) && !value.split(/\s+/).some((part) => fontSize.test(part) || fontWeight.test(part))) continue;
        warn(name, lineOf(source, match.index), `use a typ-* role instead of "${token}"`);
      }
    }
    for (const match of source.matchAll(/<([a-z][a-z0-9]*)\b([^<>]*?)>/gs)) {
      const [, element, attributes] = match;
      if (!semanticElements.has(element) || !/\bclassName\s*=/.test(attributes) || /\brole\s*=\s*["'](?:presentation|none|img)["']/.test(attributes) || /\baria-hidden(?:\s*=\s*(?:true|"true"|'true'|\{true\}))?/.test(attributes) || /\bsr-only\b/.test(attributes)) continue;
      const classValue = attributes.match(/\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)')/);
      if (classValue && !typographyClass.test(classValue[1] ?? classValue[2] ?? "")) {
        warn(name, lineOf(source, match.index), `<${element}>: add a semantic typ-* class instead of relying on inherited type`);
      }
    }
    for (const match of source.matchAll(/<Text\b([^<>]*?)>/gs)) {
      if (/\bweight\s*=/.test(match[1])) warn(name, lineOf(source, match.index), "Text: choose a semantic *-strong role instead of a custom weight");
    }
  }
}

const errors = warnings;
const visible = verbose || roots.length ? errors : errors;
for (const warning of visible) console.error(`[typography] ERROR ${warning.file}:${warning.line} ${warning.message}`);
console.log(`[typography] ${errors.length} error${errors.length === 1 ? "" : "s"} across ${targets.length} root${targets.length === 1 ? "" : "s"}.`);
if (errors.length && !warnOnly) {
  console.error("[typography] Failed. Use typ-* classes; custom font-size, font-weight, and text-color utilities are not allowed.");
  process.exitCode = 1;
} else {
  console.log(errors.length ? "[typography] Warning override: errors reported without failing." : "[typography] Passed. All text uses semantic typ-* roles.");
}

