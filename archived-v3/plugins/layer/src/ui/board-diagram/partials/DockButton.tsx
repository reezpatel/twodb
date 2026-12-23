import type { ReactNode } from "react";
import { ToolButton } from "@twodb/blocks";

/** One button in the left tool dock. `flyout` shows the open-chevron affordance. */
export function DockButton(props: {
  title: string;
  active?: boolean;
  flyout?: boolean;
  open?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <ToolButton label={props.title} size="lg" shape="soft" active={!!(props.active || props.open)} flyout={props.flyout} disabled={props.disabled} onClick={props.onClick}>
      {props.children}
    </ToolButton>
  );
}
