import { Drawer, Markdown } from "@twodb/blocks";
import { SimpleMarkdownEditor } from "@twodb/blocks/compound";
import { useState } from "react";
import type { Drawn } from "./Drawings.tsx";

/** The editor cannot show a table yet. */
const TABLE = /^\s*\|?\s*:?-{3,}:?\s*\|/m;

/** What an agent wrote beside a diagram, over the board. */
export function TextDrawer<D extends Drawn>({ diagram, by, onClose }: { diagram: D | undefined; /** Who changed it last. */ by?: (d: D) => string; onClose: () => void }) {
  // Kept while the drawer slides out.
  const [last, setLast] = useState(diagram);
  if (diagram && diagram !== last) setLast(diagram);
  const shown = diagram ?? last;
  return (
    <Drawer open={!!diagram} mobileSheet={false} title={shown ? shown.title || shown.key : "Text"} description={shown && by ? by(shown) : undefined} onOpenChange={(open) => open || onClose()}>
      {shown ? TABLE.test(shown.text) ? <Markdown level={3}>{shown.text}</Markdown> : <SimpleMarkdownEditor key={shown.id} label={`Text of ${shown.title || shown.key}`} value={shown.text} readOnly showStatus={false} /> : null}
    </Drawer>
  );
}
