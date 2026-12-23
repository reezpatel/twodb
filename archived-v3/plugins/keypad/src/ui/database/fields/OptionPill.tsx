import type { SelectOption } from "../../../shared/model.js";
import { IconButton, cn } from "@twodb/blocks";
import { OPTION_BG } from "../../lib/format.js";

export function OptionPill({ option, className, onRemove }: { option: Pick<SelectOption, "name" | "color">; className?: string; onRemove?: () => void }) {
  return (
    <span
      className={cn("inline-flex max-w-full items-center gap-1 truncate rounded-[5px] px-1.5 py-[1px] text-[12.5px] leading-[20px] text-ink", className)}
      style={{ background: OPTION_BG[option.color] ?? OPTION_BG.gray }}
    >
      <span className="truncate">{option.name}</span>
      {onRemove ? (
        <IconButton size="sm" label={`Remove ${option.name}`} className="-mr-1.5 -my-1 size-4 hover:bg-transparent" onClick={(e) => (e.stopPropagation(), onRemove())}>
          ×
        </IconButton>
      ) : null}
    </span>
  );
}
