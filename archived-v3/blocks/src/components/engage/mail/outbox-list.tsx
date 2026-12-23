import React from "react";
import { CheckCheck, Clock, Loader, RotateCw, TriangleAlert, Trash2 } from "lucide-react";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { IconButton } from "../../ui/icon-button/icon-button";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import { Text } from "../../ui/text/text";
import { listTime } from "../engage-format";
import type { EngageAccount, OutboxItem, OutboxState } from "../engage-types";

const META: Record<OutboxState, { label: string; tone: "info" | "success" | "danger" | "neutral"; icon: React.ReactNode }> = {
  queued: { label: "Queued", tone: "neutral", icon: <Clock /> },
  sending: { label: "Sending", tone: "info", icon: <Loader className="animate-spin" /> },
  sent: { label: "Sent", tone: "success", icon: <CheckCheck /> },
  failed: { label: "Failed", tone: "danger", icon: <TriangleAlert /> },
};

export interface OutboxListProps {
  items: OutboxItem[];
  accounts: EngageAccount[];
  onRetry?: (id: string) => void;
  onDiscard?: (id: string) => void;
}

/** Queue of outgoing messages with live state. Failed rows can be retried or discarded. */
export function OutboxList({ items, accounts, onRetry, onDiscard }: OutboxListProps) {
  if (!items.length) return <EmptyStateBlock title="Outbox is empty" description="Messages you send wait here until the server delivers them." />;
  return (
    <ul data-slot="outbox-list">
      {items.map((o) => {
        const m = META[o.state];
        const account = accounts.find((a) => a.id === o.accountId);
        return (
          <li key={o.id} className="flex items-start gap-3 border-b border-outline px-4 py-3">
            <span className="min-w-0 flex-1">
              <Text variant="body" weight="medium" truncate>
                {o.subject}
              </Text>
              <Text variant="caption" truncate>
                To {o.to.map((t) => t.name ?? t.address).join(", ")} · from {account?.label}
              </Text>
              {o.error ? (
                <Text variant="danger" className="mt-1 text-xs">
                  {o.error}
                </Text>
              ) : null}
              <span className="mt-1.5 flex items-center gap-2">
                <Badge tone={m.tone} size="sm" icon={m.icon}>
                  {m.label}
                </Badge>
                <Text as="span" variant="tiny">
                  {o.attempts ? `${o.attempts} ${o.attempts === 1 ? "attempt" : "attempts"} · ` : ""}
                  {listTime(o.at)}
                </Text>
              </span>
            </span>
            {o.state === "failed" ? (
              <IconButton label="Retry" onClick={() => onRetry?.(o.id)}>
                <RotateCw />
              </IconButton>
            ) : null}
            {o.state === "failed" || o.state === "queued" ? (
              <IconButton label="Discard" variant="danger" onClick={() => onDiscard?.(o.id)}>
                <Trash2 />
              </IconButton>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
