import * as React from "react";
import { ChevronRight } from "lucide-react";
import { Switch } from "../../design-elements/atoms/switch/switch";
import { Text } from "../../ui/text/text";

export interface SettingsRowData {
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  /** `toggle` shows a switch, `link` a chevron, `value` a trailing text. */
  kind: "toggle" | "link" | "value";
  checked?: boolean;
  value?: string;
}

export interface SettingsGroupData {
  id: string;
  title: string;
  rows: SettingsRowData[];
}

export interface SettingsListProps {
  groups: SettingsGroupData[];
  onToggle?: (id: string, checked: boolean) => void;
  onOpen?: (id: string) => void;
}

/** Grouped settings: toggles, links, and read-only values. */
export function SettingsList({ groups, onToggle, onOpen }: SettingsListProps) {
  return (
    <div data-slot="settings-list" className="flex flex-col gap-6 p-4">
      {groups.map((g) => (
        <section key={g.id}>
          <Text variant="label" className="mb-1.5 px-1">{g.title}</Text>
          <ul className="divide-y divide-outline rounded-[10px] border border-outline">
            {g.rows.map((r) => {
              const body = (
                <>
                  {r.icon ? <span className="text-ink-muted [&_svg]:size-4">{r.icon}</span> : null}
                  <span className="min-w-0 flex-1 text-left"><Text variant="body">{r.label}</Text>{r.description ? <Text variant="caption">{r.description}</Text> : null}</span>
                </>
              );
              return (
                <li key={r.id}>
                  {r.kind === "toggle" ? (
                    <div className="flex items-center gap-3 px-4 py-3">{body}<Switch aria-label={r.label} checked={!!r.checked} onCheckedChange={(v) => onToggle?.(r.id, v)} /></div>
                  ) : (
                    <button type="button" disabled={r.kind === "value"} onClick={() => onOpen?.(r.id)} className="flex w-full items-center gap-3 px-4 py-3 outline-none hover:bg-stone/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep">
                      {body}
                      {r.kind === "value" ? <Text variant="caption">{r.value}</Text> : <ChevronRight className="size-4 text-ink-muted" />}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
