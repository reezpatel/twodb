import { Merge } from "lucide-react";
import { Avatar } from "../../ui/avatar/avatar";
import { Button } from "../../design-elements/atoms/button/button";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import { Text } from "../../ui/text/text";
import type { ContactDuplicate } from "../engage-types";

export interface DuplicateMergeProps {
  duplicates: ContactDuplicate[];
  onMerge?: (id: string) => void;
  onDismiss?: (id: string) => void;
}

/** Suggested duplicates with merge or "not the same". */
export function DuplicateMerge({ duplicates, onMerge, onDismiss }: DuplicateMergeProps) {
  if (!duplicates.length) return <EmptyStateBlock title="No duplicates" description="We will tell you when two contacts look like the same person." />;
  return (
    <ul data-slot="duplicate-merge" className="flex flex-col gap-3 p-4">
      {duplicates.map((d) => (
        <li key={d.id} className="rounded-[10px] border border-outline p-4">
          <Text variant="label" className="mb-2">{d.reason}</Text>
          <div className="flex flex-col gap-2">
            {d.contacts.map((c) => (
              <div key={c.id} className="flex items-center gap-3">
                <Avatar name={c.name} tone={c.tone} size="sm" />
                <span className="min-w-0 flex-1">
                  <Text variant="body" weight="medium" truncate>{c.name}</Text>
                  <Text variant="caption" truncate>{[...c.emails, ...c.phones].join(" · ")} {c.source ? `· ${c.source}` : ""}</Text>
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => onMerge?.(d.id)}><Merge />Merge</Button>
            <Button size="sm" variant="ghost" onClick={() => onDismiss?.(d.id)}>Not the same</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
