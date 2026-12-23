import { useEffect, useState } from "react";
import { Button, Field, MailMessageList, MailMessageView, Select } from "@twodb/blocks";
import type { Account, Folder, Message, MessageSummary } from "../lib/engage-client";
import type { EngageClient } from "../lib/engage-client";

export function MailWorkspace({
  client,
  account,
  folder,
  folders,
  busy,
  onSync,
  onMove,
  revision,
}: {
  client: EngageClient;
  account: Account;
  folder?: Folder;
  folders: Folder[];
  busy: boolean;
  onSync: () => void;
  onMove: (messageId: string, folderId: string) => void;
  revision: number;
}) {
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [selected, setSelected] = useState<Message | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setSelected(null);
    setLoading(true);
    client
      .listMessages(account.id, folder?.id)
      .then((rows) => active && setMessages(rows))
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [client, account.id, folder?.id, revision]);
  const select = (id: string) => {
    setError("");
    client
      .getMessage(account.id, id)
      .then(setSelected)
      .catch((cause) => setError(cause.message));
  };
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.5fr)]">
      <div>
        <div className="mb-4 flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={onSync}>
            Sync mail
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <MailMessageList
          messages={messages.map((message) => ({ ...message, status: "received" }))}
          selectedId={selected?.id}
          onSelect={select}
          loading={loading}
          emptyText="No messages in this local folder. Sync to import read-only mail."
          footer="External mail is read-only. Folders and moves are only in TwoDB."
        />
      </div>
      {selected ? (
        <div>
          <Field label="Local folder">
            <Select
              aria-label="Move to local folder"
              value={selected.folderId}
              onValueChange={(id) => onMove(selected.id, id)}
              options={folders.map((item) => ({ value: item.id, label: item.name }))}
            />
          </Field>
          <MailMessageView subject={selected.subject} sender={selected.sender} recipient={selected.recipients} status="Read-only" text={selected.text} />
        </div>
      ) : null}
    </div>
  );
}
