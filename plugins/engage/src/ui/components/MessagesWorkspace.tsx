import { useEffect, useState } from "react";
import { Input, SmsList } from "@twodb/blocks";
import type { EngageClient, Sms, SmsView } from "../lib/engage-client";

const empty: Record<SmsView, string> = {
  inbox: "No text messages yet. Messages from your phone will appear here in every Space.",
  otp: "No one-time codes yet.",
  spam: "No spam.",
};
/** Text messages belong to the signed-in user and are the same in every Space. */
export function MessagesWorkspace({ client, view, onNotice, revision }: { client: EngageClient; view: SmsView; onNotice: (text: string) => void; revision: number }) {
  const [messages, setMessages] = useState<Sms[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [local, setLocal] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(
      () =>
        client
          .listSms(view, query)
          .then((rows) => active && (setMessages(rows), setError("")))
          .catch((cause) => active && setError(cause.message))
          .finally(() => active && setLoading(false)),
      150,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, view, query, revision, local]);
  const act = (run: () => Promise<unknown>) =>
    run()
      .then(() => setLocal((value) => value + 1))
      .catch((cause) => setError(cause.message));
  return (
    <div className="grid max-w-3xl gap-4">
      <Input aria-label="Search messages" placeholder="Search messages" value={query} onChange={(event) => setQuery(event.target.value)} />
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <SmsList
        messages={messages}
        loading={loading}
        emptyText={empty[view]}
        onCopyOtp={(code) => navigator.clipboard.writeText(code).then(() => onNotice("Code copied."), () => setError("Unable to copy the code."))}
        onToggleSpam={(message) => act(() => client.markSmsSpam(message.id, !message.spam))}
        onDelete={(message) => act(() => client.deleteSms(message.id))}
      />
    </div>
  );
}
