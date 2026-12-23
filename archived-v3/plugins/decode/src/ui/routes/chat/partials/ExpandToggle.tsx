import { IconButton } from "@twodb/blocks";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useExpandToggle } from "../hooks/useExpandToggle.js";

/** Header button: expand / collapse all thinking + tool blocks (the touch equivalent of pressing O). */
export function ExpandToggle({ className = "" }: { className?: string }) {
  const { expanded, toggle } = useExpandToggle();
  const label = expanded ? "Collapse all blocks" : "Expand all blocks";
  return (
    <IconButton label={label} size="md"
      data-slot="expand-toggle"
      aria-pressed={expanded}
      className={className}
      onClick={toggle}>
{expanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
</IconButton>
  );
}
