import * as React from "react";
import { Input, type InputProps } from "../../design-elements/atoms/input/input";

/** Search field pinned to the top of a popover list (bottom divider, soft input). */
function PopoverSearch({ actions, ...props }: InputProps & { actions?: React.ReactNode }) {
  return (
    <div data-slot="popover-search" className="flex items-center gap-2 border-b border-outline p-2">
      <Input size="sm" appearance="soft" autoFocus {...props} />
      {actions}
    </div>
  );
}

export { PopoverSearch };
