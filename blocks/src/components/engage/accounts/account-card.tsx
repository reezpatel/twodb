import { ChevronRight, Users } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Text } from "../../ui/text/text";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { syncAgo } from "../engage-format";
import { SyncBadge } from "../shell/sync-badge";
import type { EngageAccount } from "../engage-types";
import { PROVIDER_LABEL, ProviderMark } from "./provider-mark";

export interface AccountCardProps {
  account: EngageAccount;
  onOpen?: (id: string) => void;
}

/** Account summary row: provider, address, sync health, sharing. */
export function AccountCard({ account: a, onOpen }: AccountCardProps) {
  return (
    <button type="button" data-slot="account-card" onClick={() => onOpen?.(a.id)} className={cn("flex w-full items-center gap-3 rounded-[10px] border bg-paper p-3 text-left outline-none transition-colors hover:bg-stone/50 focus-visible:outline-2 focus-visible:outline-ion-deep", a.sync === "error" ? "border-destructive/50" : "border-outline")}>
      <ProviderMark provider={a.provider} />
      <span className="min-w-0 flex-1">
        <Text variant="body" weight="medium" truncate>{a.label}</Text>
        <Text variant="caption" truncate>{a.address}</Text>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <SyncBadge state={a.sync} />
          <Text as="span" variant="tiny">{syncAgo(a.lastSyncAt)}</Text>
          {a.sharedWith?.length ? <Badge size="sm" icon={<Users />}>{a.sharedWith.length}</Badge> : null}
          {a.role !== "owner" ? <Badge size="sm">{a.role === "send" ? "Can send" : a.role === "read" ? "Read only" : "Manager"}</Badge> : null}
        </span>
        <Text variant="tiny" className="hidden">{PROVIDER_LABEL[a.provider]}</Text>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-muted" />
    </button>
  );
}
