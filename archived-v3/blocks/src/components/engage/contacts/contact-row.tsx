import { Star } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Avatar } from "../../ui/avatar/avatar";
import { Text } from "../../ui/text/text";
import type { EngageContact } from "../engage-types";

export interface ContactRowProps {
  contact: EngageContact;
  selected?: boolean;
  onSelect?: (id: string) => void;
}

/** One contact in a list. */
export function ContactRow({ contact, selected, onSelect }: ContactRowProps) {
  return (
    <button type="button" data-slot="contact-row" aria-current={selected ? "true" : undefined} onClick={() => onSelect?.(contact.id)} className={cn("flex w-full items-center gap-3 border-b border-outline px-4 py-2.5 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep", selected ? "bg-stone" : "hover:bg-stone/50")}>
      <Avatar name={contact.name} tone={contact.tone} size="md" />
      <span className="min-w-0 flex-1">
        <Text variant="body" weight="medium" truncate>{contact.name}</Text>
        <Text variant="caption" truncate>{contact.org ?? contact.emails[0] ?? contact.phones[0]}</Text>
      </span>
      {contact.starred ? <Star className="size-4 fill-warning text-warning" aria-label="Favorite" /> : null}
    </button>
  );
}
