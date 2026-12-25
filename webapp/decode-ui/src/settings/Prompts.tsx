import { Field, Input, Textarea } from "@twodb/blocks";
import { MessageSquareText } from "lucide-react";
import type { PromptRow } from "../api/decode.ts";
import { useDecode } from "../parts/context.tsx";
import { goodName, ListPage, toName } from "./parts.tsx";

const none = { edited_at: 0, edited_by: "" as PromptRow["edited_by"] };
export function PromptsPage() {
  const { shared, me } = useDecode();
  return (
    <ListPage<PromptRow>
      title="Prompts"
      one="prompt"
      about="Messages to use again. Written as /name, with any agent."
      icon={<MessageSquareText />}
      items={shared!.prompts}
      describe={(p) => p.description || p.text.slice(0, 120)}
      fresh={{ ...none, edited_by: me!.user, name: "", description: "", text: "" }}
      good={(p) => goodName(p.name) && !!p.text.trim()}
      toShared={(row) => ({ Prompt: { row } })}
      toId={(p) => ({ Prompt: { id: p.id } })}
      edit={(p, set) => (
        <>
          <Field label="Name" hint="Small letters, digits and -">
            <Input value={p.name} onChange={(e) => set({ name: toName(e.target.value) })} autoFocus startIcon="/" />
          </Field>
          <Field label="What it is for">
            <Input value={p.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Text" hint="$ARGUMENTS is what is typed after the name, $1 to $9 are its words.">
            <Textarea rows={10} value={p.text} onChange={(e) => set({ text: e.target.value })} />
          </Field>
        </>
      )}
    />
  );
}
