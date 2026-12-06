import { Badge } from "@twodb/blocks";

export interface CountBadgeProps {
  count: number;
  noun: string;
  /** Optional "plugin-a, plugin-b" detail under the count. */
  detail?: string;
}

/** Dumb/presentational — "2 API keys" with an optional quieter second line. */
export function CountBadge({ count, noun, detail }: CountBadgeProps) {
  if (count === 0) return <span className="text-[12px] text-muted-foreground">Nothing yet</span>;
  return (
    <span className="flex flex-col gap-0.5">
      <Badge tone="info" className="w-fit">
        {count} {noun}
        {count === 1 ? "" : "s"}
      </Badge>
      {detail ? <span className="truncate text-[11px] text-muted-foreground">via {detail}</span> : null}
    </span>
  );
}

