import * as React from "react";
import { Check, CheckCircle2, ChevronDown, CircleDashed, ExternalLink, GitMerge, GitPullRequest, GitPullRequestArrow, GitPullRequestClosed, MessageSquare, X, XCircle } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { EmptyState } from "../src/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "../src/popover";
import { cn } from "../src/utils";

export type PRCheckStatus = "success" | "failure" | "pending" | "cancelled" | "skipped";
export interface PRCheck {
  id: string | number;
  name: string;
  status: PRCheckStatus;
  /** Optional details or a finished run link. */
  description?: string;
  url?: string;
}
export interface PRListItem {
  id: string | number;
  number: number;
  title: string;
  /** Opens the actual pull request. */
  url: string;
  repository?: string;
  author: { name: string; src?: string };
  /** Already formatted, e.g. "opened 2 hours ago". */
  opened: string;
  sourceBranch?: string;
  targetBranch?: string;
  approvals: number;
  requiredApprovals?: number;
  checks: PRCheck[];
  /** The merge action is rendered only when this is true. */
  mergeable: boolean;
  draft?: boolean;
  merged?: boolean;
  closed?: boolean;
  labels?: string[];
  comments?: number;
  additions?: number;
  deletions?: number;
  merging?: boolean;
}
export interface PRListProps extends Omit<React.ComponentProps<"div">, "children"> {
  pullRequests: PRListItem[];
  label?: string;
  onMerge?: (pullRequest: PRListItem) => void;
  mergeLabel?: string;
  empty?: React.ReactNode;
}

/** A GitHub-style pull-request list with linked titles, checks, and merge state. */
export function PRList({ pullRequests, label = "Pull requests", onMerge, mergeLabel = "Merge", empty, className, ...props }: PRListProps) {
  if (!pullRequests.length) return <>{empty ?? <EmptyState icon={<GitPullRequest />} title="No pull requests" description="Open a pull request to review a branch with your team." />}</>;
  return <div data-slot="pr-list" aria-label={label} className={cn("w-full overflow-hidden rounded-[10px] border border-outline bg-card", className)} {...props}>
    <ul className="divide-y divide-outline">{pullRequests.map((pr) => <PRRow key={pr.id} pr={pr} onMerge={onMerge} mergeLabel={mergeLabel} />)}</ul>
  </div>;
}

function PRRow({ pr, onMerge, mergeLabel }: { pr: PRListItem; onMerge?: PRListProps["onMerge"]; mergeLabel: string }) {
  const counts = pr.checks.reduce((all, check) => ({ ...all, [check.status]: all[check.status] + 1 }), { success: 0, failure: 0, pending: 0, cancelled: 0, skipped: 0 } as Record<PRCheckStatus, number>);
  const failed = counts.failure + counts.cancelled;
  const pending = counts.pending;
  const checkState = failed ? "failure" : pending ? "pending" : "success";
  const checksText = failed ? `${failed} failing` : pending ? `${pending} pending` : `${counts.success} passing`;
  const StateIcon = pr.merged ? GitMerge : pr.closed ? GitPullRequestClosed : pr.draft ? GitPullRequestArrow : GitPullRequest;
  const state = pr.merged ? "merged" : pr.closed ? "closed" : pr.draft ? "draft" : "open";
  const approved = pr.requiredApprovals !== undefined && pr.approvals >= pr.requiredApprovals;
  return <li data-slot="pr-row" data-state={state} data-mergeable={pr.mergeable || undefined} className="p-4 transition-colors hover:bg-elevation-3/50">
    <div className="flex items-start gap-3">
      <StateIcon aria-label={state} className={cn("mt-0.5 size-4 shrink-0", pr.merged ? "text-ion-deep" : pr.closed || pr.draft ? "text-ink-muted" : "text-success")} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <a href={pr.url} target="_blank" rel="noopener noreferrer" className="typ-body-bold min-w-0 rounded-sm text-pretty outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">{pr.title}</a>
          {pr.draft ? <Badge size="sm">Draft</Badge> : null}
          {pr.labels?.map((label) => <Badge key={label} size="sm" tone="neutral" shape="pill">{label}</Badge>)}
        </div>
        <div className="typ-caption mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{pr.repository ? `${pr.repository} ` : ""}#{pr.number}</span><span aria-hidden>·</span><span>{pr.opened}</span><span aria-hidden>·</span><span>by {pr.author.name}</span>
          {pr.comments !== undefined ? <span className="inline-flex items-center gap-1"><MessageSquare aria-hidden className="size-3" />{pr.comments}</span> : null}
        </div>
        {pr.sourceBranch || pr.targetBranch ? <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5"><span className="typ-chip max-w-full truncate rounded-sm bg-elevation-3 px-1.5 py-0.5">{pr.sourceBranch}</span><span aria-hidden className="typ-caption">→</span><span className="typ-chip max-w-full truncate rounded-sm bg-elevation-3 px-1.5 py-0.5">{pr.targetBranch}</span>{pr.additions !== undefined || pr.deletions !== undefined ? <span className="typ-chip ml-1 tabular-nums"><span className="text-success">+{pr.additions ?? 0}</span> <span className="text-destructive">−{pr.deletions ?? 0}</span></span> : null}</div> : null}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={cn("inline-flex items-center gap-1.5", approved ? "typ-success-body" : "typ-caption")} aria-label={`${pr.approvals} approvals${pr.requiredApprovals !== undefined ? `, ${pr.requiredApprovals} required` : ""}`}>{approved ? <CheckCircle2 className="size-3.5" /> : <Avatar name={pr.author.name} src={pr.author.src} size="xs" />}<span>{pr.approvals} {pr.approvals === 1 ? "approval" : "approvals"}{pr.requiredApprovals !== undefined ? ` / ${pr.requiredApprovals} required` : ""}</span></span>
          <Popover><PopoverTrigger asChild><Button size="xs" variant="outline" data-slot="pr-checks-trigger" data-state={checkState} aria-label={`Checks for #${pr.number}: ${checksText}`} className={cn(failed ? "text-destructive" : pending ? "text-warning" : "text-success")}>
            {failed ? <XCircle /> : pending ? <CircleDashed className="animate-spin motion-reduce:animate-none" /> : <CheckCircle2 />}{checksText}<ChevronDown />
          </Button></PopoverTrigger><PopoverContent size="md" padding="none" placement="bottom-start" aria-label={`Checks for pull request ${pr.number}`}>
            <div className="flex items-center justify-between gap-3 border-b border-outline px-3 py-2.5"><p className="typ-body-bold">Checks</p><span className="typ-caption">{pr.checks.length} total</span></div>
            <ul className="max-h-72 overflow-y-auto p-1.5">{pr.checks.map((check) => <li key={check.id} className="flex items-start gap-2.5 rounded-sm px-2 py-2">
              <CheckStatusIcon status={check.status} />
              <div className="min-w-0 flex-1">{check.url ? <a href={check.url} target="_blank" rel="noopener noreferrer" className="typ-body-bold rounded-sm outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">{check.name}<ExternalLink aria-hidden className="ml-1 inline size-3" /></a> : <p className="typ-body-bold">{check.name}</p>}{check.description ? <p className="typ-caption mt-0.5">{check.description}</p> : null}</div>
              <span className="typ-caption shrink-0 capitalize">{check.status}</span>
            </li>)}</ul>
          </PopoverContent></Popover>
          {pr.mergeable && onMerge ? <Button size="sm" variant="primary" loading={pr.merging} disabled={pr.merging} onClick={() => onMerge(pr)} className="ml-auto"><GitMerge />{pr.merging ? "Merging" : mergeLabel}</Button> : null}
        </div>
      </div>
    </div>
  </li>;
}

function CheckStatusIcon({ status }: { status: PRCheckStatus }) {
  return status === "success" ? <Check aria-label="Passed" className="mt-0.5 size-4 text-success" /> : status === "failure" || status === "cancelled" ? <X aria-label={status === "failure" ? "Failed" : "Cancelled"} className="mt-0.5 size-4 text-destructive" /> : status === "pending" ? <CircleDashed aria-label="Pending" className="mt-0.5 size-4 text-warning" /> : <CircleDashed aria-label="Skipped" className="mt-0.5 size-4 text-ink-muted" />;
}

