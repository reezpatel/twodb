import { Mail, MessageSquare, Pencil, Phone } from "lucide-react";
import { Avatar } from "../../ui/avatar/avatar";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Button } from "../../design-elements/atoms/button/button";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import type { EngageContact } from "../engage-types";

export interface ContactCardProps {
  contact: EngageContact;
  onEdit?: () => void;
  onEmail?: (address: string) => void;
  onCall?: (phone: string) => void;
  onMessage?: (phone: string) => void;
}

/** Contact detail with quick actions. */
export function ContactCard({ contact, onEdit, onEmail, onCall, onMessage }: ContactCardProps) {
  return (
    <div data-slot="contact-card" className="flex flex-col gap-5 p-5">
      <div className="flex flex-col items-center gap-2 text-center">
        <Avatar name={contact.name} tone={contact.tone} size="xl" />
        <Text as="h3" variant="title">{contact.name}</Text>
        {contact.org ? <Text variant="muted">{[contact.title, contact.org].filter(Boolean).join(" · ")}</Text> : null}
        <Badge size="sm">{contact.source ? `From ${contact.source}` : "Engage contact"}</Badge>
      </div>
      <div className="flex justify-center gap-2">
        <Button variant="secondary" disabled={!contact.emails[0]} onClick={() => onEmail?.(contact.emails[0]!)}><Mail />Email</Button>
        <Button variant="secondary" disabled={!contact.phones[0]} onClick={() => onMessage?.(contact.phones[0]!)}><MessageSquare />Message</Button>
        <Button variant="secondary" disabled={!contact.phones[0]} onClick={() => onCall?.(contact.phones[0]!)}><Phone />Call</Button>
        <IconButton label="Edit" variant="outline" size="lg" onClick={onEdit}><Pencil /></IconButton>
      </div>
      <dl className="divide-y divide-outline rounded-[10px] border border-outline">
        {contact.emails.map((e) => <div key={e} className="px-4 py-2.5"><Text variant="tiny">Email</Text><Text variant="body">{e}</Text></div>)}
        {contact.phones.map((p) => <div key={p} className="px-4 py-2.5"><Text variant="tiny">Phone</Text><Text variant="body">{p}</Text></div>)}
        {contact.notes ? <div className="px-4 py-2.5"><Text variant="tiny">Notes</Text><Text variant="body">{contact.notes}</Text></div> : null}
      </dl>
    </div>
  );
}
