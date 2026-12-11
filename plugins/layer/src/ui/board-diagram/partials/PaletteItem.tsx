import type { ReactNode } from "react";
import { PaletteTile } from "@twodb/blocks";

/** A draggable / clickable palette cell. Payload travels in dataTransfer; the canvas decodes it on drop. */
export function PaletteItem(props: { payload: object; title: string; onClick(): void; children: ReactNode; label?: string; active?: boolean }) {
  return (
    <PaletteTile
      title={props.title}
      caption={props.label}
      active={props.active}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/layer", JSON.stringify(props.payload));
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={props.onClick}
    >
      {props.children}
    </PaletteTile>
  );
}
