import { ListTodo } from "lucide-react";
import { cn } from "../../lib/utils";
import { Badge } from "../design-elements/atoms/badge/badge";

export interface ListCardProps {
  name: string;
  openCount: number;
  dueTodayCount: number;
  onClick: () => void;
}

/** Task-list summary card (Home grid). */
function ListCard({ name, openCount, dueTodayCount, onClick }: ListCardProps) {
  return (
    <button type="button" data-slot="list-card" className="flex flex-col rounded-xl border border-outline bg-paper p-4 text-left shadow-sm transition-shadow outline-none hover:shadow-md focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={onClick}>
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-ion/10 text-ion-deep">
            <ListTodo className="size-3.5" />
          </span>
          <span className="text-sm font-semibold text-ink">{name}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          {dueTodayCount > 0 ? <Badge tone="warning">{dueTodayCount} today</Badge> : null}
          <span className="font-mono text-ink-muted">{openCount}</span>
        </div>
      </div>
      <div className={cn("mt-3 text-xs", openCount === 0 ? "text-ink-muted/60 italic" : "text-ink-muted")}>{openCount === 0 ? "No open tasks" : `${openCount} open · ${dueTodayCount} due today`}</div>
    </button>
  );
}

export { ListCard };
