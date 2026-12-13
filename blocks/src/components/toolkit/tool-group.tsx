import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";
import { Checkbox } from "../ui/form/checkbox";
import { DataCell, DataRow, DataTable, TableCard } from "../design-elements/atoms/data-table/data-table";

export interface ToolGroupTool {
  key: string;
  name: string;
  method: string;
  path?: string;
  description?: string;
}

export interface ToolGroupProps {
  appName: string;
  slug: string;
  tools: ToolGroupTool[];
  enabled: Set<string>;
  open: boolean;
  disabled?: boolean;
  onOpenChange: (open: boolean) => void;
  onToggle: (keys: string[], on: boolean) => void;
}

const METHOD_TONE: Record<string, BadgeTone> = { GET: "info", POST: "success", PUT: "warning", PATCH: "warning", DELETE: "danger" };

/** Collapsible app section: tri-state "all" checkbox in the header, one checkbox row per tool. */
function ToolGroup(p: ToolGroupProps) {
  const on = p.tools.filter((t) => p.enabled.has(t.key)).length;
  const all = on === p.tools.length;
  return (
    <section data-slot="tool-group" className="grid gap-2">
      <div className="flex items-center gap-3 px-1">
        <Checkbox
          aria-label={`Enable all ${p.appName} tools`}
          checked={all ? true : on > 0 ? "indeterminate" : false}
          disabled={p.disabled}
          onCheckedChange={(v) => p.onToggle(p.tools.map((t) => t.key), v === true)}
        />
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={p.open} onClick={() => p.onOpenChange(!p.open)}>
          <ChevronRight className={cn("size-4 shrink-0 text-ink-muted transition-transform", p.open && "rotate-90")} />
          <span className="truncate text-[13px] font-semibold text-ink">{p.appName}</span>
          <span className="font-mono text-[11px] text-ink-muted">{p.slug}</span>
          <span className="ml-auto shrink-0 text-[12px] text-ink-muted">
            {on} / {p.tools.length}
          </span>
        </button>
      </div>
      {p.open ? (
        <TableCard>
          <DataTable minWidth="none" columns={["", "Tool", { label: "Method", mobile: false }, { label: "Description", mobile: false }]}>
            {p.tools.map((t) => (
              <DataRow key={t.key} onClick={p.disabled ? undefined : () => p.onToggle([t.key], !p.enabled.has(t.key))}>
                <DataCell className="w-10">
                  <Checkbox
                    aria-label={`Enable ${t.key}`}
                    checked={p.enabled.has(t.key)}
                    disabled={p.disabled}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={(v) => p.onToggle([t.key], v === true)}
                  />
                </DataCell>
                <DataCell tone="strong" className="font-mono">
                  <span className="block max-w-[16rem] truncate sm:max-w-none" title={`${t.method} ${t.path}`}>
                    {t.name}
                  </span>
                </DataCell>
                <DataCell hideOnMobile>
                  <Badge tone={METHOD_TONE[t.method] ?? "neutral"}>{t.method}</Badge>
                </DataCell>
                <DataCell hideOnMobile tone="muted" truncate="lg">
                  <span title={t.description}>{t.description || "—"}</span>
                </DataCell>
              </DataRow>
            ))}
          </DataTable>
        </TableCard>
      ) : null}
    </section>
  );
}

export { ToolGroup };
