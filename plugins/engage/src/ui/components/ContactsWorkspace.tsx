import { useEffect, useState } from "react";
import { Button, ContactEditor, ContactList, Input, type ContactDraft } from "@twodb/blocks";
import type { Account, Contact, EngageClient } from "../lib/engage-client";

const blank = (): ContactDraft => ({ name: "", email: "", phone: "", company: "", notes: "", pinned: false });
export function ContactsWorkspace({
  client,
  account,
  busy,
  onSave,
  onDelete,
  revision,
}: {
  client: EngageClient;
  account: Account;
  busy: boolean;
  onSave: (contact: Contact | null, draft: ContactDraft) => void;
  onDelete: (contact: Contact) => void;
  revision: number;
}) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Contact | null>(null);
  const [draft, setDraft] = useState<ContactDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(
      () =>
        client
          .listContacts(account.id, query)
          .then((rows) => active && setContacts(rows))
          .catch((cause) => active && setError(cause.message))
          .finally(() => active && setLoading(false)),
      150,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, account.id, query, revision]);
  const edit = (contact: Contact | null) => {
    setSelected(contact);
    setDraft(
      contact
        ? { name: contact.name, email: contact.email, phone: contact.phone, company: contact.company, notes: contact.notes, pinned: contact.pinned }
        : blank(),
    );
  };
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.2fr)]">
      <div className="grid content-start gap-3">
        <Input aria-label="Search contacts" placeholder="Search contacts" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button variant="secondary" onClick={() => edit(null)}>
          New local contact
        </Button>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <ContactList
          contacts={contacts}
          selectedId={selected?.id}
          onSelect={(id) => edit(contacts.find((contact) => contact.id === id) ?? null)}
          loading={loading}
        />
      </div>
      {draft ? (
        <ContactEditor
          value={draft}
          onChange={setDraft}
          busy={busy}
          onClose={() => setDraft(null)}
          onSubmit={() => {
            onSave(selected, draft);
            setDraft(null);
          }}
          onDelete={
            selected
              ? () => {
                  onDelete(selected);
                  setDraft(null);
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}
