import { AgentLog, Alert, LogNote, Plan, Text, WorkingLine } from "@twodb/blocks";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { tasksOf } from "./words.ts";
import { grouped, Log, openQuestion, type ChatHost } from "./lib/index.ts";
import { GroupRow, RowView, type RowActions } from "./Rows.tsx";

export interface StepsProps {
  label: string;
  /** Must stay the same object for the same part of a log. */
  host: Pick<ChatHost, "open" | "openPage">;
  /** The agent is still at it. */
  working?: boolean;
  /** What it does now. */
  about?: string | null;
  /** Above the first step. */
  above?: ReactNode;
}
/** What an agent did, only to look at: a part of its log, such as one turn. It grows while the agent works. */
export function Steps({ label, host, working, about, above }: StepsProps) {
  const log = useMemo(() => new Log(host), [host]);
  const { rows, plan, ready, offline, error, deleted } = useSyncExternalStore(log.watch, log.now);
  const actions = useMemo<RowActions>(() => ({ openPage: host.openPage }), [host]);
  const items = useMemo(() => grouped(rows.filter((r) => r.type !== "plan")), [rows]);
  const question = openQuestion(rows);
  const thought = rows.some((r) => r.type === "thinking" && r.text.trim());
  return (
    <AgentLog label={label}>
      {above}
      {deleted ? <Text variant="muted">This is not there any more.</Text> : !ready && !rows.length ? <Text variant="muted">Loading…</Text> : null}
      {ready && !working && rows.length && !thought ? <LogNote>This model does not tell its thoughts.</LogNote> : null}
      {plan.length ? <Plan todos={tasksOf(plan)} /> : null}
      {items.map((r) => ("tools" in r ? <GroupRow key={r.key} group={r} actions={actions} /> : <RowView key={r.key} row={r} actions={actions} />))}
      {question ? <LogNote>It asks: {question.card.text || question.card.fields[0]?.text}</LogNote> : null}
      {offline ? <Alert tone="warning">{error ?? "The server cannot be reached. It is tried again by itself."}</Alert> : null}
      {working && !question && !deleted ? <WorkingLine>{about ?? "Working"}</WorkingLine> : null}
    </AgentLog>
  );
}
