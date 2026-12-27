import { Crown, Search, ShieldCheck, UserMinus, UserPlus } from "lucide-react";
import * as React from "react";
import { Avatar } from "../avatar";
import { Badge } from "../badge";
import { Button } from "../button";
import { Input } from "../input";
import { Stack } from "../layout";
import { Text } from "../text";

export interface KeeperMember {
  id: string;
  name: string;
  email?: string;
  owner?: boolean;
  current?: boolean;
}
export interface KeeperMemberPickerProps {
  members: KeeperMember[];
  available: KeeperMember[];
  selected?: string[];
  onAdd: (id: string) => void;
  onRemove?: (id: string) => void;
  onTransfer?: (id: string) => void;
  busyId?: string;
  disabled?: boolean;
  label?: string;
}

/** Searchable current-workspace member list; the owner is never removable. */
export function KeeperMemberPicker({ members, available, onAdd, onRemove, onTransfer, busyId, disabled, label = "Board members" }: KeeperMemberPickerProps) {
  const [text, setText] = React.useState("");
  const memberIds = new Set(members.map((member) => member.id));
  const choices = available.filter((person) => !memberIds.has(person.id) && `${person.name} ${person.email ?? ""}`.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase()));
  return (
    <Stack data-slot="keeper-member-picker" gap="lg" aria-label={label}>
      <Stack gap="sm">
        <Text as="h3" variant="heading">People with full access</Text>
        <Text variant="caption">Every member can edit content and membership. Ownership is transferred atomically.</Text>
        <ul className="divide-y divide-outline rounded-[10px] border border-outline bg-card">
          {members.map((member) => (
            <li key={member.id} className="flex min-h-16 flex-wrap items-center gap-3 px-3 py-2">
              <Avatar name={member.name} size="sm" />
              <div className="min-w-0 flex-1 basis-40"><Text as="div" type="body-bold" truncate>{member.name}</Text>{member.email ? <Text variant="hint" truncate>{member.email}</Text> : null}</div>
              {member.owner ? <Badge size="sm" tone="solid" icon={<Crown />}>Owner</Badge> : null}
              {member.current ? <Badge size="sm">You</Badge> : null}
              {!member.owner && onTransfer ? <Button variant="outline" size="sm" loading={busyId === member.id} disabled={disabled} onClick={() => onTransfer(member.id)}><ShieldCheck /> Make owner</Button> : null}
              {!member.owner && onRemove ? <Button variant="quiet" size="iconLg" aria-label={`Remove ${member.name}`} loading={busyId === member.id} disabled={disabled} onClick={() => onRemove(member.id)}><UserMinus /></Button> : null}
            </li>
          ))}
        </ul>
      </Stack>
      <Stack gap="sm">
        <Text as="h3" variant="subheading">Add a workspace member</Text>
        <Input aria-label="Search workspace members" value={text} onChange={(event) => setText(event.target.value)} placeholder="Search by name or email" startIcon={<Search />} />
        {text.trim() ? (
          <ul className="max-h-60 divide-y divide-outline overflow-y-auto rounded-[10px] border border-outline bg-card" aria-label="Matching workspace members">
            {choices.map((person) => <li key={person.id} className="flex items-center gap-3 px-3 py-2"><div className="min-w-0 flex-1"><Text truncate>{person.name}</Text>{person.email ? <Text variant="hint" truncate>{person.email}</Text> : null}</div><Button variant="secondary" size="sm" disabled={disabled || !!busyId} onClick={() => { onAdd(person.id); setText(""); }}><UserPlus /> Add</Button></li>)}
            {!choices.length ? <li className="p-4"><Text variant="muted">{available.some((p) => !memberIds.has(p.id)) ? "No matching workspace members." : "Every workspace member is already on this board."}</Text></li> : null}
          </ul>
        ) : null}
      </Stack>
    </Stack>
  );
}
