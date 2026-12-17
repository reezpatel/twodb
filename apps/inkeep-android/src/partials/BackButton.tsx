import { ArrowLeft } from "lucide-react";
import { IconButton } from "@twodb/blocks";

/** Mobile back affordance for PageToolbar's `leading` slot. */
export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <IconButton label="Back" size="lg" className="-ml-2" onClick={onClick}>
      <ArrowLeft />
    </IconButton>
  );
}
