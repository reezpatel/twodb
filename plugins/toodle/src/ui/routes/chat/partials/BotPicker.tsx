import { Bot as BotIcon } from "lucide-react";
import { PickerField, Select } from "@twodb/blocks";
import type { Bot } from "../../../lib/chat-client";

/** Dropdown of the workspace's bots (agent participants). Never takes a typed id. */
export function BotPicker(props: { id: string; bots: Bot[]; value: string; onChange: (botId: string) => void }) {
  const selected = props.bots.find((bot) => bot.id === props.value);
  return (
    <PickerField
      icon={selected?.avatarEmoji ? <span className="text-sm leading-none">{selected.avatarEmoji}</span> : <BotIcon size={14} />}
      description={selected?.description ?? undefined}
    >
      <Select id={props.id} value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        {props.bots.map((bot) => (
          <option key={bot.id} value={bot.id}>
            {bot.name}
          </option>
        ))}
      </Select>
    </PickerField>
  );
}
