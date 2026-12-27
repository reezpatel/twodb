import { isValidElement } from "react";
import type { FlowNode } from "./layout";

/** Two values that look the same, also icons (`<Mail />`) that were made again. */
function same(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || depth > 5) return false;
  if (isValidElement(a) || isValidElement(b)) return isValidElement(a) && isValidElement(b) && a.type === b.type && a.key === b.key && same(a.props, b.props, depth + 1);
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return Array.isArray(a) === Array.isArray(b) && [...keys].every((k) => same(x[k], y[k], depth + 1));
}
/** Except for its place, which the canvas has on its own. */
export const sameNode = (a: FlowNode, b: FlowNode) => same({ ...a, x: 0, y: 0 }, { ...b, x: 0, y: 0 });
