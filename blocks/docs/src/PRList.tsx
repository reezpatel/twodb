import { useState } from "react";
import { Badge, Button, Stack } from "@twodb/blocks/atoms";
import { PRList, type PRListItem } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const checks = {
 passing: [
  { id: "lint", name: "Lint and typecheck", status: "success" as const, description: "Completed in 42s" },
  { id: "test", name: "Unit and integration tests", status: "success" as const, description: "128 tests passed" },
  { id: "build", name: "Production build", status: "success" as const, description: "Completed in 1m 18s" },
  { id: "preview", name: "Preview deployment", status: "success" as const, description: "Preview is ready" },
 ],
 pending: [
  { id: "lint", name: "Lint and typecheck", status: "success" as const, description: "Completed in 38s" },
  { id: "test", name: "Unit and integration tests", status: "pending" as const, description: "Running 84 of 128 tests" },
  { id: "build", name: "Production build", status: "pending" as const, description: "Waiting for tests" },
 ],
 failing: [
  { id: "lint", name: "Lint and typecheck", status: "success" as const, description: "Completed in 41s" },
  { id: "test", name: "Unit and integration tests", status: "failure" as const, description: "2 tests failed in checkout.test.ts" },
  { id: "build", name: "Production build", status: "skipped" as const, description: "Skipped after test failure" },
  { id: "preview", name: "Preview deployment", status: "cancelled" as const, description: "Cancelled by workflow" },
 ],
};
const initialPRs: PRListItem[] = [
 { id: "scopes", number: 184, title: "Add workspace scopes to skills and MCP servers", url: "https://github.com/twodb/twodb/pull/184", repository: "twodb/twodb", author: { name: "Nora Bell" }, opened: "opened 2 hours ago", sourceBranch: "feat/scoped-tools", targetBranch: "main", approvals: 2, requiredApprovals: 2, checks: checks.passing, mergeable: true, labels: ["enhancement", "ready"], comments: 8, additions: 842, deletions: 126 },
 { id: "agenda", number: 183, title: "Add calendar agenda and daily schedule compounds", url: "https://github.com/twodb/twodb/pull/183", repository: "twodb/twodb", author: { name: "Theo Lang" }, opened: "opened yesterday", sourceBranch: "feat/calendar-agenda", targetBranch: "main", approvals: 1, requiredApprovals: 2, checks: checks.pending, mergeable: true, labels: ["ui"], comments: 3, additions: 426, deletions: 18 },
 { id: "checkout", number: 181, title: "Fix checkout totals when discounts overlap", url: "https://github.com/twodb/twodb/pull/181", repository: "twodb/storefront", author: { name: "Maya King" }, opened: "opened 3 days ago", sourceBranch: "fix/discount-totals", targetBranch: "main", approvals: 0, requiredApprovals: 1, checks: checks.failing, mergeable: false, labels: ["bug"], comments: 12, additions: 96, deletions: 22 },
 { id: "tokens", number: 179, title: "Draft: migrate remaining surfaces to semantic colors", url: "https://github.com/twodb/twodb/pull/179", repository: "twodb/twodb", author: { name: "Rae Moore" }, opened: "opened last week", sourceBranch: "chore/color-migration", targetBranch: "main", approvals: 0, checks: checks.pending, mergeable: false, draft: true, labels: ["draft"], comments: 1 },
];

export function PRListExample() {
 const [prs, setPRs] = useState(initialPRs);
 const [merging, setMerging] = useState<string | number | null>(null);
 const [lastMerged, setLastMerged] = useState<number | null>(null);
 const merge = (pr: PRListItem) => {
  setMerging(pr.id);
  window.setTimeout(() => { setPRs((current) => current.map((item) => item.id === pr.id ? { ...item, mergeable: false, merged: true, merging: false } : item)); setMerging(null); setLastMerged(pr.number); }, 650);
 };
 return <AtomShowcase category="compound" title="PR list" description="Pull requests at a glance: the actual link, review progress, branches, every check, and a merge action only when the PR is mergeable.">
  <AtomSection id="pr-list-review" title="Review queue" description="Open the checks summary for a detailed run list. Titles and linked check runs open in a new tab; merging remains controlled by the app.">
   <div className="px-4 py-5">
    <PRList pullRequests={prs.map((pr) => ({ ...pr, merging: merging === pr.id }))} onMerge={merge} />
    <Stack direction="row" align="center" gap="sm" className="mt-3"><p aria-live="polite" className="typ-caption">{lastMerged ? `Merged PR #${lastMerged}.` : "No PR merged in this example yet."}</p><Button size="sm" variant="ghost" onClick={() => { setPRs(initialPRs); setLastMerged(null); setMerging(null); }}>Reset</Button></Stack>
   </div>
  </AtomSection>
  <AtomSection id="pr-list-states" title="Merge and review states" description="Passing checks do not imply mergeability. Approval requirements and failing checks stay visible independently of the action.">
   <div className="grid gap-3 px-4 py-5 md:grid-cols-2">
    <div className="rounded-lg border border-outline p-4"><Stack gap="sm"><Badge size="sm" tone="success">Mergeable</Badge><p className="typ-body-muted">Two approvals, four passing checks, and an available Merge action.</p></Stack></div>
    <div className="rounded-lg border border-outline p-4"><Stack gap="sm"><Badge size="sm" tone="danger">Not mergeable</Badge><p className="typ-body-muted">Failed checks, missing approvals, or draft status can all leave the action absent.</p></Stack></div>
   </div>
  </AtomSection>
  <AtomSection id="pr-list-empty" title="Empty"><div className="px-4 py-5"><PRList pullRequests={[]} /></div></AtomSection>
  <AtomUsage label="PRList" code={`<PRList\n  pullRequests={[\n    {\n      id: "scopes",\n      number: 184,\n      title: "Add workspace scopes",\n      url: "https://github.com/acme/app/pull/184",\n      repository: "acme/app",\n      author: { name: "Nora Bell" },\n      opened: "opened 2 hours ago",\n      sourceBranch: "feat/scopes",\n      targetBranch: "main",\n      approvals: 2,\n      requiredApprovals: 2,\n      mergeable: true,\n      checks: [\n        { id: "test", name: "Tests", status: "success" },\n        { id: "build", name: "Build", status: "success" },\n      ],\n    },\n  ]}\n  onMerge={(pr) => mergePullRequest(pr.number)}\n/>`} />
 </AtomShowcase>;
}

