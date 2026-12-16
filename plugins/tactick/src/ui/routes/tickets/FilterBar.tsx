import { ListFilter, X } from "lucide-react";
import { Badge, Button, Picker } from "@twodb/blocks";
import { Avatar, PriorityIcon, StatusIcon, TypeIcon } from "../../components/Visuals";
import { useBoardCtx } from "../../lib/board-context";
import { useMembers } from "../../lib/members";
import { CATEGORIES, PRIORITIES } from "../../lib/meta";
import { DateField } from "../../components/PropertyPickers";

interface Props {
  get: (k: string) => string | null;
  set: (k: string, v: string | null) => void;
  clear: () => void;
  activeCount: number;
}
const csv = (s: string | null) => (s ? s.split(",") : []);
function FilterButton({ label, count, ...rest }: { label: string; count: number } & React.ComponentProps<"button">) {
  return (
    <Button type="button" {...rest} variant={count ? "secondary" : "dashed"} size="field">
      {label}
      {count ? <Badge tone="solid">{count}</Badge> : null}
    </Button>
  );
}

/** Multi-select filters use OR within a dimension and AND between dimensions. */
export function FilterBar({ get, set, clear, activeCount }: Props) {
  const { config } = useBoardCtx();
  const { members } = useMembers();
  const multi = (param: string, label: string, options: { id: string; label: string; icon?: React.ReactNode }[]) => (
    <Picker
      multiple
      searchable={options.length > 6}
      value={csv(get(param))}
      onChange={(v) => set(param, v.length ? v.join(",") : null)}
      options={options}
      trigger={<FilterButton label={label} count={csv(get(param)).length} />}
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ListFilter className="size-4 text-ink-muted" />
      {multi(
        "status",
        "Status",
        config.statuses.map((s) => ({ id: s.id, label: s.name, icon: <StatusIcon category={s.category} color={s.color} /> })),
      )}
      {multi(
        "category",
        "Category",
        CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
      )}
      {multi("assignee", "Assignee", [
        { id: "none", label: "Unassigned" },
        ...members.map((m) => ({ id: m.id, label: m.name, icon: <Avatar name={m.name} image={m.image} size={16} /> })),
      ])}
      {multi("priority", "Priority", [
        { id: "none", label: "No priority", icon: <PriorityIcon priority={null} /> },
        ...PRIORITIES.map((p) => ({ id: p.id, label: p.label, icon: <PriorityIcon priority={p.id} /> })),
      ])}
      {multi("type", "Type", [
        { id: "none", label: "No type" },
        ...config.ticketTypes.map((t) => ({ id: t.id, label: t.name, icon: <TypeIcon icon={t.icon} color={t.color} /> })),
      ])}
      {config.labels.length
        ? multi(
            "label",
            "Label",
            config.labels.map((l) => ({ id: l.id, label: l.name, icon: <span className="size-2.5 rounded-full" style={{ background: l.color }} /> })),
          )
        : null}
      <span className={getParamClass(get("dueAfter"))}>
        <DateField value={get("dueAfter")} onChange={(v) => set("dueAfter", v)} label="Due after" />
      </span>
      <span className={getParamClass(get("dueBefore"))}>
        <DateField value={get("dueBefore")} onChange={(v) => set("dueBefore", v)} label="Due before" />
      </span>
      {activeCount ? (
        <Button type="button" variant="muted" size="xs" onClick={clear}>
          <X className="size-3" />
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
const getParamClass = (value: string | null) => (value ? "rounded-sm ring-1 ring-ion-deep" : "");
