import { useState } from "react";
import { SimpleMarkdownEditor } from "../../compound/simple-markdown-editor";
import { Drawer } from "../../src";
import type { Diagram, ScreenProps } from "./types";

/** What a `SceneView` needs for the texts. The path says which one is read. */
export const withTexts = (all: Diagram[], { note, go }: Pick<ScreenProps, "note" | "go">) => ({
  scenes: all.map((d) => ({ ...d, hasText: !!d.text })),
  textOf: note ?? undefined,
  onText: (id: string) => go({ note: id }),
});

/** What an agent wrote beside a diagram, over the board. */
export function TextDrawer({ all, note, go }: Pick<ScreenProps, "note" | "go"> & { all: Diagram[] }) {
  const d = all.find((x) => x.id === note && x.text);
  // Kept while the drawer slides out.
  const [last, setLast] = useState(d);
  if (d && d !== last) setLast(d);
  const shown = d ?? last;
  return (
    <Drawer open={!!d} mobileSheet={false} title={shown?.title ?? "Text"} description={shown?.by} onOpenChange={() => go({ note: null })}>
      {shown ? <SimpleMarkdownEditor key={shown.id} label={`Text of ${shown.title}`} value={shown.text} readOnly showStatus={false} /> : null}
    </Drawer>
  );
}
