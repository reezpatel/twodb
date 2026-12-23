import { QtyStepper as BlocksQtyStepper } from "@twodb/blocks";
import { formatQty } from "../lib/format";

/** Thin adapter: formats the quantity, delegates rendering to blocks. */
export function QtyStepper({
  quantity,
  unit,
  low,
  onDelta,
  size,
}: {
  quantity: number;
  unit: string;
  low?: boolean;
  onDelta: (d: number) => void;
  size?: "sm" | "md" | "lg";
}) {
  return <BlocksQtyStepper display={formatQty(quantity)} quantity={quantity} unit={unit} low={low} size={size} onDelta={onDelta} />;
}
