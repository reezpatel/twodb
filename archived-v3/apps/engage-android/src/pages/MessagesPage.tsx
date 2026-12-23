import { useMemo, useState } from "react";
import { Settings } from "lucide-react";
import { Alert, EmptyState, IconButton, PageHeader, SearchInput, SegmentedControl, SmsList, type SmsListItem } from "@twodb/blocks";
import { api } from "../lib/client";
import { native } from "../lib/native";
import type { SmsView } from "../lib/types";
import { useApp } from "../state/AppProvider";
import { useSms, useSmsStatus } from "../hooks/useSms";
import { SmsSetup } from "./SmsSetup";

const EMPTY: Record<SmsView, string> = {
  inbox: "No text messages yet. New ones appear here as they arrive.",
  otp: "No one-time codes yet.",
  spam: "No spam.",
};

export function MessagesPage() {
  const { toast } = useApp();
  const { status, refresh } = useSmsStatus();
  const [view, setView] = useState<SmsView>("inbox");
  const [query, setQuery] = useState("");
  const [setup, setSetup] = useState(false);
  const { messages, queued, loading, error, reload } = useSms(view, query.trim());

  // Not captured yet: shown first in the inbox, marked "Queued". Other views are server-side filters.
  const waiting = useMemo<SmsListItem[]>(() => {
    if (view !== "inbox") return [];
    const q = query.trim().toLowerCase();
    return queued
      .filter((m) => !q || m.sender.toLowerCase().includes(q) || m.body.toLowerCase().includes(q))
      .map((m) => ({ id: m.id, sender: m.sender, body: m.body, receivedAt: m.receivedAt, pending: true }));
  }, [queued, view, query]);
  const items = useMemo<SmsListItem[]>(() => [...waiting, ...messages], [waiting, messages]);

  const act = (run: () => Promise<unknown>, done?: string) =>
    run().then(
      () => {
        if (done) toast(done, "success");
        reload();
      },
      (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong", "error"),
    );

  const failed = queued.filter((m) => m.status === "failed");
  const needsSetup = status && !status.receiveSms;

  return (
    <div className="flex flex-col gap-3 px-4 pt-4 pb-6">
      <PageHeader
        className="mb-0"
        title="Messages"
        description={status && status.pending > 0 ? `${status.pending} waiting to upload` : undefined}
        actions={
          <IconButton label="Message settings" active={setup} onClick={() => setSetup((open) => !open)}>
            <Settings />
          </IconButton>
        }
      />
      {setup ? <SmsSetup status={status} onChanged={refresh} /> : null}
      {needsSetup && !setup ? (
        <Alert tone="warning" icon action={{ label: "Set up", onClick: () => setSetup(true) }}>
          Engage can’t read incoming text messages yet.
        </Alert>
      ) : null}
      {failed.length > 0 ? (
        <Alert tone="danger" icon action={{ label: "Retry", onClick: () => void act(() => native.smsRetryFailed()) }}>
          {failed.length} {failed.length === 1 ? "message was" : "messages were"} rejected by the server{failed[0]?.error ? `: ${failed[0].error}` : "."}
        </Alert>
      ) : null}
      <SegmentedControl<SmsView>
        size="md"
        aria-label="Message view"
        value={view}
        onChange={setView}
        options={[
          { value: "inbox", label: "Inbox" },
          { value: "otp", label: "Codes" },
          { value: "spam", label: "Spam" },
        ]}
      />
      <SearchInput aria-label="Search messages" placeholder="Search messages" value={query} onChange={(e) => setQuery(e.target.value)} />
      {error && waiting.length === 0 && messages.length === 0 ? (
        <Alert tone="warning" icon action={{ label: "Retry", onClick: reload }}>
          {error}
        </Alert>
      ) : error ? (
        <Alert tone="info" icon>
          Offline. Showing what’s on this phone.
        </Alert>
      ) : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState title={EMPTY[view]} />
      ) : (
        <SmsList
          messages={items}
          loading={loading}
          onCopyOtp={(code) => navigator.clipboard.writeText(code).then(() => toast("Code copied", "success"), () => toast("Couldn’t copy the code", "error"))}
          onToggleSpam={(m) => void act(() => api.markSpam(m.id, !m.spam))}
          onDelete={(m) => void act(() => api.deleteSms(m.id), "Message deleted")}
        />
      )}
    </div>
  );
}
