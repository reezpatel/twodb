import { UserPlus, X } from "lucide-react";
import { Avatar } from "../../ui/avatar/avatar";
import { Button } from "../../design-elements/atoms/button/button";
import { NativeSelect } from "../../design-elements/atoms/select/native-select";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import type { EngageMember, ShareRole } from "../engage-types";

const ROLE_HELP: Record<ShareRole, string> = { owner: "Owner", manage: "Manage account and sharing", send: "Read and send mail", read: "Read only" };

export interface SharePanelProps {
  owner: EngageMember;
  members: EngageMember[];
  /** Workbench members that can still be added. */
  candidates: { id: string; name: string; email: string }[];
  inviteId: string;
  inviteRole: Exclude<ShareRole, "owner">;
  onInviteChange: (id: string, role: Exclude<ShareRole, "owner">) => void;
  onAdd?: () => void;
  onRoleChange?: (memberId: string, role: Exclude<ShareRole, "owner">) => void;
  onRemove?: (memberId: string) => void;
  canManage?: boolean;
}

/** Share one mailbox with other people in the workbench. Everyone shared sees the whole mailbox. */
export function SharePanel({ owner, members, candidates, inviteId, inviteRole, onInviteChange, onAdd, onRoleChange, onRemove, canManage = true }: SharePanelProps) {
  return (
    <section data-slot="share-panel" className="flex flex-col gap-3">
      <Text variant="heading">Sharing</Text>
      <div className="flex items-center gap-3"><Avatar name={owner.name} size="sm" /><span className="min-w-0 flex-1"><Text variant="body" truncate>{owner.name}</Text><Text variant="caption" truncate>{owner.email}</Text></span><Text variant="caption">Owner</Text></div>
      {members.map((m) => (
        <div key={m.id} className="flex items-center gap-3">
          <Avatar name={m.name} size="sm" />
          <span className="min-w-0 flex-1"><Text variant="body" truncate>{m.name}</Text><Text variant="caption" truncate>{m.email}</Text></span>
          {canManage ? (
            <>
              <NativeSelect size="sm" span="md" aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => onRoleChange?.(m.id, e.target.value as Exclude<ShareRole, "owner">)}>
                {(["manage", "send", "read"] as const).map((r) => <option key={r} value={r}>{ROLE_HELP[r]}</option>)}
              </NativeSelect>
              <IconButton label={`Remove ${m.name}`} variant="danger" onClick={() => onRemove?.(m.id)}><X /></IconButton>
            </>
          ) : <Text variant="caption">{ROLE_HELP[m.role]}</Text>}
        </div>
      ))}
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-outline pt-3">
          <NativeSelect span="lg" aria-label="Person" value={inviteId} onChange={(e) => onInviteChange(e.target.value, inviteRole)}>
            <option value="">Choose a person…</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.email}</option>)}
          </NativeSelect>
          <NativeSelect span="md" aria-label="Access" value={inviteRole} onChange={(e) => onInviteChange(inviteId, e.target.value as Exclude<ShareRole, "owner">)}>
            {(["manage", "send", "read"] as const).map((r) => <option key={r} value={r}>{ROLE_HELP[r]}</option>)}
          </NativeSelect>
          <Button disabled={!inviteId} onClick={onAdd}><UserPlus />Share</Button>
        </div>
      ) : null}
      <Text variant="hint">People you share with can see every message, event and contact in this account.</Text>
    </section>
  );
}
