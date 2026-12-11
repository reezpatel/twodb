import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Star } from "lucide-react";
import { IconRailItem } from "@twodb/blocks";
import { AppsIcon, pluginIcon } from "./pluginIcons";
import type { PluginSummary } from "./plugins/types";

export interface AppsPopoverProps {
  plugins: PluginSummary[];
  favorites: string[];
  activeId: string;
  onOpen: (plugin: PluginSummary) => void;
  onToggleFavorite: (id: string) => void;
}

/** Rail icon that opens a secondary list of every app. Starred apps are pinned to the rail itself. */
export function AppsPopover({ plugins, favorites, activeId, onOpen, onToggleFavorite }: AppsPopoverProps) {
  const [open, setOpen] = React.useState(false);
  const apps = plugins.filter((plugin) => plugin.ui);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <IconRailItem icon={AppsIcon} label="All apps" active={open} />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          data-slot="console-apps-popover"
          side="right"
          align="start"
          sideOffset={10}
          className="z-50 max-h-[70vh] w-64 overflow-y-auto rounded-[12px] border border-outline bg-popover p-2 text-ink shadow-lg outline-none"
        >
          <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Apps</p>
          {apps.length === 0 && <p className="px-2 py-2 text-[13px] text-muted-foreground">No apps installed</p>}
          <ul className="space-y-0.5">
            {apps.map((plugin) => {
              const Icon = pluginIcon(plugin.id);
              const fav = favorites.includes(plugin.id);
              return (
                <li key={plugin.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-current={activeId === plugin.id ? "page" : undefined}
                    onClick={() => {
                      setOpen(false);
                      onOpen(plugin);
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-paper-grid hover:text-ink focus-visible:bg-paper-grid focus-visible:text-ink aria-[current=page]:text-ink"
                  >
                    <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                    <span className="truncate">{plugin.name}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={fav ? `Remove ${plugin.name} from sidebar` : `Pin ${plugin.name} to sidebar`}
                    aria-pressed={fav}
                    onClick={() => onToggleFavorite(plugin.id)}
                    className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground outline-none transition-colors hover:bg-paper-grid hover:text-ink focus-visible:bg-paper-grid"
                  >
                    <Star className={fav ? "size-4 fill-current text-ink" : "size-4"} strokeWidth={1.5} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
