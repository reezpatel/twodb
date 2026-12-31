import { EmptyState, SplitView } from "@twodb/blocks";
import { MailOpen } from "lucide-react";
import { useCallback, useMemo } from "react";
import { Navigate, useLocation, useParams } from "react-router";
import type { ThreadInfo } from "../api/engage.ts";
import { useEngage } from "../parts/context.tsx";
import { useBase, useGo } from "../parts/nav.tsx";
import { AccountWarnings } from "../settings/connect.tsx";
import { DraftsPage } from "../write/DraftsPage.tsx";
import { Conversation } from "./Conversation.tsx";
import type { ListQuery } from "./data.ts";
import { ThreadList } from "./ThreadList.tsx";

export const VIEWS: Record<string, string> = { inbox: "Inbox", starred: "Starred", snoozed: "Snoozed", sent: "Sent", archive: "Archive", all: "All mail", spam: "Spam", trash: "Trash" };

/** The address of a list. */
export function mailPath(q: { view: string; account?: string | null; label?: string | null; unread?: boolean }, thread?: string) {
  const s = new URLSearchParams();
  if (q.account) s.set("account", q.account);
  if (q.label) s.set("label", q.label);
  if (q.unread) s.set("unread", "1");
  return `/mail/${q.view}${thread ? `/${thread}` : ""}${s.size ? `?${s}` : ""}`;
}

export function MailPage() {
  const { start } = useEngage();
  const { view = "inbox", thread } = useParams();
  const { search } = useLocation();
  const go = useGo();
  const base = useBase();
  const s = new URLSearchParams(search);
  const [account, label, unread] = [s.get("account"), s.get("label"), s.get("unread") === "1"];
  const query = useMemo<ListQuery>(() => ({ view, accounts: account ? [account] : [], label, unread_only: unread }), [view, account, label, unread]);
  const open = useCallback((id: string | undefined) => go(mailPath({ view, account, label, unread }, id)), [go, view, account, label, unread]);
  const moved = useCallback((_: ThreadInfo[]) => open(undefined), [open]);
  if (view === "drafts") return <DraftsPage />;
  if (!(view in VIEWS)) return <Navigate to={`${base}/mail/inbox`} replace />;
  const name = label ? (start.labels.find((l) => l.id === label)?.name ?? "Label") : VIEWS[view]!;
  const of = account ? start.accounts.find((a) => a.id === account) : undefined;
  return (
    <SplitView
      list={
        <ThreadList key={JSON.stringify(query)} query={query} title={of ? `${name}, ${of.name}` : name} open={thread} onOpen={open} onUnreadOnly={(on) => go(mailPath({ view, account, label, unread: on }, thread))}>
          <AccountWarnings accounts={of ? [of] : start.accounts} />
        </ThreadList>
      }
      detail={thread ? <Conversation key={thread} id={thread} onClose={() => open(undefined)} onMoved={moved} /> : undefined}
      empty={<EmptyState size="fill" icon={<MailOpen />} title="Choose a conversation" description="Press ? to see all keys." />}
    />
  );
}
