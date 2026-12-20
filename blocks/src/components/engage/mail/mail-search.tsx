import { Clock, Paperclip, Star, Mail } from "lucide-react";
import { SearchInput } from "../../ui/search-input/search-input";
import { Chip } from "../../design-elements/atoms/chip/chip";
import { Text } from "../../ui/text/text";

export interface MailSearchProps {
  query: string;
  onQueryChange: (q: string) => void;
  recent: string[];
  filters: { unread: boolean; attachments: boolean; starred: boolean };
  onFilters: (f: MailSearchProps["filters"]) => void;
  onPickRecent?: (q: string) => void;
}

/** Search field with quick filters and recent searches. Results use `ThreadList`. */
export function MailSearch({ query, onQueryChange, recent, filters, onFilters, onPickRecent }: MailSearchProps) {
  return (
    <div data-slot="mail-search" className="flex flex-col gap-3 p-4">
      <SearchInput size="lg" autoFocus aria-label="Search mail" placeholder="Search mail, people, attachments" value={query} onChange={(e) => onQueryChange(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Chip size="sm" icon={<Mail />} selected={filters.unread} onClick={() => onFilters({ ...filters, unread: !filters.unread })}>Unread</Chip>
        <Chip size="sm" icon={<Paperclip />} selected={filters.attachments} onClick={() => onFilters({ ...filters, attachments: !filters.attachments })}>Has attachment</Chip>
        <Chip size="sm" icon={<Star />} selected={filters.starred} onClick={() => onFilters({ ...filters, starred: !filters.starred })}>Starred</Chip>
      </div>
      {query ? null : (
        <div>
          <Text variant="label" className="mb-1">Recent</Text>
          {recent.map((r) => (
            <button key={r} type="button" onClick={() => onPickRecent?.(r)} className="flex w-full items-center gap-3 rounded-[8px] px-2 py-2 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
              <Clock className="size-4 text-ink-muted" />
              <Text variant="body">{r}</Text>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
