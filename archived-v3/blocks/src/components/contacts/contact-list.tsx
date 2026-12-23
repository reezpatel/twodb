import { Button } from "../design-elements/atoms/button/button";
import { EmptyState } from "../ui/empty-state/empty-state";

export interface ContactSummary {
  id: string;
  name: string;
  email: string;
  company?: string;
  pinned?: boolean;
}
export interface ContactListProps {
  contacts: ContactSummary[];
  selectedId?: string;
  onSelect: (id: string) => void;
  loading?: boolean;
  emptyText?: string;
}
/** Generic account/contact-book list; data and mutations stay in the owning plugin. */
export function ContactList({ contacts, selectedId, onSelect, loading, emptyText = "No contacts." }: ContactListProps) {
  if (loading)
    return (
      <p role="status" className="text-ink-muted">
        Loading contacts…
      </p>
    );
  if (!contacts.length) return <EmptyState title={emptyText} description="Contacts are stored only in TwoDB." />;
  return (
    <ul data-slot="contact-list" className="divide-y divide-outline">
      {contacts.map((contact) => (
        <li key={contact.id}>
          <Button
            variant={selectedId === contact.id ? "secondary" : "ghost"}
            className="h-auto w-full justify-start px-2.5 py-3 text-left"
            onClick={() => onSelect(contact.id)}
          >
            <span className="min-w-0">
              <strong className="block truncate text-sm">
                {contact.pinned ? "★ " : ""}
                {contact.name || contact.email}
              </strong>
              <small className="block truncate text-ink-muted">
                {contact.email}
                {contact.company ? ` · ${contact.company}` : ""}
              </small>
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
