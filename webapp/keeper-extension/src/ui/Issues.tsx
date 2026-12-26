import { Badge, Button } from "@twodb/blocks";
import { useState } from "react";
import type { IssueChoice } from "../api/keeper.generated";
import type { KeeperState, SyncIssue } from "../state";
import { message } from "../messages";
import { Empty, ErrorNotice } from "./Common";
import { formatTime } from "./useKeeper";

export function Issues({ state, reload }: { state: KeeperState; reload: () => Promise<void> }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const issues = state.issues.filter((issue) => issue.state === "open");
  const resolve = async (issue: SyncIssue, choice: IssueChoice): Promise<void> => {
    setBusy(issue.id); setError(null);
    try { await message({ type: "issue.resolve", issue, choice }); await reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Recovery failed. Both versions were kept."); }
    finally { setBusy(null); }
  };
  return <section className="keeper-section"><div className="keeper-row"><h2>Conflicts & recovery</h2><Badge tone={issues.length ? "warning" : "success"}>{issues.length} open</Badge></div>
    <p className="keeper-muted">Nothing is silently resolved by URL or last-write-wins. Dismiss leaves both versions untouched. Local failures use a complete reconciliation before retrying.</p>
    <ErrorNotice error={error} />
    {!issues.length ? <Empty>No open browser issues. Server-side deleted/archived recovery remains available in Keeper web/Mac.</Empty> : null}
    {issues.map((issue) => <article className="keeper-issue" key={issue.id}><div className="keeper-row"><strong>{issue.kind.replaceAll("_", " ")}</strong><span className="keeper-muted">{formatTime(issue.created_at)}</span></div><p className="keeper-muted">{issue.details}</p><span className="keeper-muted">Code: {issue.code}</span><div className="keeper-actions">{(["keep_keeper", "keep_chrome", "keep_both", "retry", "dismiss"] as IssueChoice[]).map((choice) => <Button key={choice} size="sm" variant={choice === "dismiss" ? "ghost" : "secondary"} loading={busy === issue.id} onClick={() => void resolve(issue, choice)}>{label(choice)}</Button>)}</div></article>)}
  </section>;
}
function label(choice: IssueChoice): string { return choice.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()); }
