import type { ConfigIssue, ReleaseConfig, ReleaseFile } from "./types.ts";

export function inspectConfig(config: ReleaseConfig, files: Pick<ReleaseFile, "path">[] = []): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const paths = new Set(files.map((file) => file.path));
  const safeSource = (path: string) => path.startsWith("/") && !path.includes("..") && !path.includes("\\") && !/[\u0000-\u001f]/.test(path);
  config.redirects.forEach((rule, index) => {
    if (!safeSource(rule.source)) issues.push(issue(`redirects.${index}.source`, "Use a safe site path beginning with /."));
    if (!rule.destination || !/^(?:\/|https:\/\/)/.test(rule.destination)) issues.push(issue(`redirects.${index}.destination`, "Use a site path or an absolute HTTPS URL."));
    if (rule.source === rule.destination) issues.push(issue(`redirects.${index}.destination`, "This redirect points to itself.", "error", "redirect_loop"));
    if (![301, 302, 307, 308].includes(rule.status)) issues.push(issue(`redirects.${index}.status`, "Choose 301, 302, 307 or 308."));
  });
  config.rewrites.forEach((rule, index) => {
    if (!safeSource(rule.source)) issues.push(issue(`redirects.${index}.source`, "Use a safe site path beginning with /."));
    if (!safeSource(rule.destination)) issues.push(issue(`rewrites.${index}.destination`, "Rewrites are internal and must target a safe path on this site.", "error", "external_rewrite"));
    if (rule.source === rule.destination) issues.push(issue(`rewrites.${index}.destination`, "Source and destination must differ."));
  });
  config.headers.forEach((rule, index) => {
    if (!safeSource(rule.source)) issues.push(issue(`headers.${index}.source`, "Use a safe path or path pattern beginning with /."));
    if (!rule.headers.length) issues.push(issue(`headers.${index}.headers`, "Add at least one response header.", "warning"));
    rule.headers.forEach((header, h) => {
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header.name)) issues.push(issue(`headers.${index}.headers.${h}.name`, "This is not a valid HTTP header name."));
      if (/[\r\n]/.test(header.value)) issues.push(issue(`headers.${index}.headers.${h}.value`, "Header values cannot contain newlines."));
      if (header.name.toLowerCase() === "content-length") issues.push(issue(`headers.${index}.headers.${h}.name`, "Publish controls Content-Length from the stored object."));
    });
  });
  if (config.spa_fallback && !config.spa_fallback.startsWith("/")) issues.push(issue("spa_fallback", "Use a site path such as /index.html."));
  if (config.not_found && !config.not_found.startsWith("/")) issues.push(issue("not_found", "Use a site path such as /404.html."));
  if (files.length && config.not_found && !paths.has(config.not_found)) issues.push(issue("not_found", "The selected build does not contain this custom 404 target.", "warning", "missing_target"));
  if (files.length && config.spa_fallback && !paths.has(config.spa_fallback)) issues.push(issue("spa_fallback", "The selected build does not contain this SPA fallback.", "warning", "missing_target"));
  if (config.spa_fallback) issues.push(issue("spa_fallback", "Check that the fallback does not catch missing static assets unintentionally.", "warning", "asset_fallback"));
  return issues;
}

const issue = (path: string, message: string, severity: ConfigIssue["severity"] = "error", code = "invalid_value"): ConfigIssue => ({ path, message, severity, code });

export const sameConfig = (a: ReleaseConfig, b: ReleaseConfig): boolean => JSON.stringify(a) === JSON.stringify(b);

export const newRuleId = (): string => globalThis.crypto?.randomUUID?.() ?? `rule-${Date.now()}-${Math.random().toString(36).slice(2)}`;
