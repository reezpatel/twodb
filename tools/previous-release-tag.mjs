import { execFileSync } from "node:child_process";

/** Pick the newest tag whose release workflow succeeded, not merely a pushed tag. */
export function previousReleaseTag(runs, tags) {
  const successful = new Set(runs.filter((run) => run.console || run.plugins).map((run) => run.headSha));
  return tags.find((tag) => successful.has(tag.sha))?.tag;
}

if (process.argv[1]?.endsWith("previous-release-tag.mjs")) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const runs = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const names = execFileSync("git", ["tag", "--sort=-v:refname", "--merged", "HEAD", "v[0-9]*.[0-9]*.[0-9]*"], { encoding: "utf8" });
  const tags = names.split("\n").filter(Boolean).map((tag) => ({ tag, sha: execFileSync("git", ["rev-list", "-n", "1", tag], { encoding: "utf8" }).trim() }));
  process.stdout.write(previousReleaseTag(runs, tags) ?? "");
}
