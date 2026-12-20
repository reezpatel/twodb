import type { EngageTone } from "./engage-types";

/** Zone fill (dots, swatches). Fills only — never text. */
export const toneDot: Record<EngageTone, string> = {
  neutral: "bg-stone-hatch",
  ion: "bg-ion",
  tritium: "bg-tritium",
  transmute: "bg-transmute",
  materials: "bg-materials",
};
