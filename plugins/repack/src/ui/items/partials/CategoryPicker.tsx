import { Button, cn } from "@twodb/blocks";
import { CATEGORIES } from "../../lib/catalog";

export function CategoryPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
      {CATEGORIES.map((c) => {
        const active = value === c.id;
        return (
          <Button
            type="button"
            key={c.id}
            variant={active ? "primary" : "outline"}
            aria-pressed={active}
            onClick={() => onChange(c.id)}
            className={cn(
              "h-auto flex-col gap-1.5 rounded-lg px-1 py-2.5 text-center text-[11px] leading-tight font-semibold",
              active && "border-transparent text-white shadow-md hover:bg-transparent",
            )}
            style={active ? { background: c.color } : undefined}
          >
            <c.icon className="size-5" style={active ? undefined : { color: c.color }} />
            {c.short}
          </Button>
        );
      })}
    </div>
  );
}
