import { Button, EmojiPicker, Field, Popover, PopoverContent, PopoverTrigger } from "@twodb/blocks";
import { useState } from "react";

const recent = ["🔖", "📚", "🧭", "💡", "🔗", "📝", "🗂️", "⭐"];

export function BoardIconField({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const [open, setOpen] = useState(false);
  return <Field label="Board icon">
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="w-fit" aria-label="Choose board icon"><span aria-hidden className="typ-heading-3">{value}</span> Change emoji</Button>
      </PopoverTrigger>
      <PopoverContent size="auto" padding="none" aria-label="Board icon" onCloseAutoFocus={(event) => event.preventDefault()}>
        <EmojiPicker recent={recent} onPick={(icon) => { onChange(icon); setOpen(false); }} />
      </PopoverContent>
    </Popover>
  </Field>;
}
