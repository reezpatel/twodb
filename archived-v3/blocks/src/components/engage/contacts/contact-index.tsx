import { Users } from "lucide-react";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import { Text } from "../../ui/text/text";
import type { EngageContact } from "../engage-types";
import { ContactRow } from "./contact-row";

export interface ContactIndexProps {
  contacts: EngageContact[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}

/** Alphabetical contact list with sticky letter headers. */
export function ContactIndex({ contacts, selectedId, onSelect }: ContactIndexProps) {
  if (!contacts.length) return <EmptyStateBlock icon={<Users />} title="No contacts yet" description="Contacts from your accounts appear here. You can also add your own." />;
  const sorted = [...contacts].sort((a, b) => a.name.localeCompare(b.name));
  const groups = new Map<string, EngageContact[]>();
  for (const c of sorted) groups.set(c.name[0]!.toUpperCase(), [...(groups.get(c.name[0]!.toUpperCase()) ?? []), c]);
  return (
    <div data-slot="contact-index">
      {[...groups].map(([letter, list]) => (
        <section key={letter}>
          <Text as="h4" variant="label" className="sticky top-0 border-b border-outline bg-stone/90 px-4 py-1 backdrop-blur">{letter}</Text>
          {list.map((c) => <ContactRow key={c.id} contact={c} selected={selectedId === c.id} onSelect={onSelect} />)}
        </section>
      ))}
    </div>
  );
}
