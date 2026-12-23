import { Inbox, WifiOff } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import { Text } from "../../ui/text/text";
import type { EngageAccount, MailThread } from "../engage-types";
import { ThreadRow, type ThreadRowProps } from "./thread-row";

export interface ThreadListProps extends Pick<ThreadRowProps, "density"> {
  threads: MailThread[];
  accounts: EngageAccount[];
  selectedId?: string;
  /** Label each row with its account (unified inbox). */
  showAccount?: boolean;
  state?: "ready" | "loading" | "error" | "offline";
  errorText?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  onSelect?: (id: string) => void;
  onToggleStar?: (id: string) => void;
}

function SkeletonRow() {
  return (
    <div aria-hidden className="flex gap-3 border-b border-outline px-4 py-3">
      <span className="size-9 shrink-0 animate-pulse rounded-full bg-stone" />
      <span className="flex-1 space-y-2">
        <span className="block h-3 w-1/3 animate-pulse rounded bg-stone" />
        <span className="block h-3 w-4/5 animate-pulse rounded bg-stone" />
        <span className="block h-3 w-3/5 animate-pulse rounded bg-stone" />
      </span>
    </div>
  );
}

/** Conversation list with loading, error, offline and empty states. */
export function ThreadList({ threads, accounts, selectedId, showAccount, state = "ready", errorText, emptyTitle = "Inbox zero", emptyDescription = "New mail shows up here as soon as it syncs.", density, onSelect, onToggleStar }: ThreadListProps) {
  if (state === "loading") return <div aria-busy role="status" aria-label="Loading conversations">{Array.from({ length: 6 }, (_, i) => <SkeletonRow key={i} />)}</div>;
  if (state === "error") return <div className="p-4"><Alert tone="danger">{errorText ?? "Could not read the local database."}</Alert></div>;
  return (
    <div data-slot="thread-list">
      {state === "offline" ? <Alert layout="banner" tone="warning" icon={<WifiOff />}>You are offline. Showing synced mail; sending resumes when you reconnect.</Alert> : null}
      {threads.length === 0 ? (
        <EmptyStateBlock icon={<Inbox />} title={emptyTitle} description={emptyDescription} />
      ) : (
        <>
          {threads.map((t) => (
            <ThreadRow key={t.id} thread={t} density={density} selected={selectedId === t.id} account={showAccount ? accounts.find((a) => a.id === t.accountId) : undefined} onSelect={onSelect} onToggleStar={onToggleStar} />
          ))}
          <Text variant="caption" align="center" className="p-4">{threads.length} conversations</Text>
        </>
      )}
    </div>
  );
}
