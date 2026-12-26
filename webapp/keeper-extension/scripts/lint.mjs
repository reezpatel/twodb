import { readFile, readdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const failures = [];
for (const file of await sourceFiles(new URL("src/", root))) {
  const text = await readFile(file, "utf8");
  const name = file.pathname;
  const rules = [
    [/\beval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|innerHTML\s*=/g, "dynamic code/HTML is forbidden"],
    [/\bconsole\.(log|debug|info|warn|error)\s*\(/g, "extension source must not log private protocol data"],
    [/archived-v3|inkeep-extension|legacy/g, "legacy extension code/import reference is forbidden"],
    [/\bdocument\.write\s*\(/g, "document.write is forbidden"],
  ];
  for (const [pattern, message] of rules) if (pattern.test(text)) failures.push(`${name}: ${message}`);
}
const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
const required = ["bookmarks", "storage", "alarms", "contextMenus", "sidePanel", "tabs"];
if (JSON.stringify(manifest.permissions) !== JSON.stringify(required)) failures.push("manifest permissions differ from the minimal reviewed set");
if (manifest.side_panel && !manifest.permissions.includes("sidePanel")) failures.push("side_panel requires the sidePanel permission");
if (manifest.host_permissions || manifest.content_scripts || manifest.permissions.includes("identity") || manifest.permissions.includes("history") || manifest.permissions.includes("cookies")) failures.push("broad browsing/host permissions are forbidden");
if (manifest.background?.type !== "module" || manifest.manifest_version !== 3) failures.push("MV3 module worker is required");
if (manifest.content_security_policy?.extension_pages?.includes("unsafe-eval") || manifest.content_security_policy?.extension_pages?.includes("unsafe-inline")) failures.push("unsafe extension CSP is forbidden");
if (failures.length) { console.error(failures.join("\n")); process.exitCode = 1; }
else console.log(`Source audit passed (${(await sourceFiles(new URL("src/", root))).length} files); strict tsc performs semantic lint.`);

async function sourceFiles(directory, output = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name, directory);
    if (entry.isDirectory()) await sourceFiles(new URL(`${entry.name}/`, directory), output);
    else if (/\.(ts|tsx)$/.test(entry.name)) output.push(url);
  }
  return output;
}
