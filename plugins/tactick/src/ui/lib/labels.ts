import { post } from "./api";
import type { Label } from "./types";

/** Quick-add uses board labels as TwoDoo-style #tags. */
export async function ensureLabel(boardPrefix: string, existing: Label[], name: string): Promise<string> {
  const clean = name.trim();
  const found = existing.find((label) => label.name.toLowerCase() === clean.toLowerCase());
  if (found) return found.id;
  const label = await post<Label>(`/boards/${boardPrefix}/labels`, { name: clean, color: "#6b7280" });
  return label.id;
}
