import type { Priority, StatusCategory, EpicStatus } from "./types";

/** Fixed status semantics use theme tokens; PALETTE remains explicit for saved, user-selected colors. */
export const STATUS_COLORS = {
  neutral: "var(--ink-muted)",
  info: "var(--info)",
  active: "var(--warning)",
  success: "var(--success)",
  danger: "var(--destructive)",
} as const;

export const PRIORITIES: { id: Priority; label: string; color: string; rank: number }[] = [
  { id: "urgent", label: "Urgent", color: STATUS_COLORS.danger, rank: 0 },
  { id: "high", label: "High", color: STATUS_COLORS.active, rank: 1 },
  { id: "medium", label: "Medium", color: STATUS_COLORS.info, rank: 2 },
  { id: "low", label: "Low", color: STATUS_COLORS.neutral, rank: 3 },
];
export const priorityMeta = (p: Priority | null) => PRIORITIES.find((x) => x.id === p) ?? null;

export const CATEGORIES: { id: StatusCategory; label: string }[] = [
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
  { id: "canceled", label: "Canceled" },
];
export const isOpen = (c: StatusCategory | undefined) => c === "backlog" || c === "todo" || c === "in_progress";

export const EPIC_STATUSES: { id: EpicStatus; label: string; color: string }[] = [
  { id: "proposed", label: "Proposed", color: STATUS_COLORS.neutral },
  { id: "planned", label: "Planned", color: STATUS_COLORS.info },
  { id: "active", label: "Active", color: STATUS_COLORS.active },
  { id: "completed", label: "Completed", color: STATUS_COLORS.success },
  { id: "canceled", label: "Canceled", color: STATUS_COLORS.danger },
];
export const epicStatusMeta = (s: EpicStatus) => EPIC_STATUSES.find((x) => x.id === s)!;

export const RELATIONS = [
  { id: "blocks", label: "Blocks", inverse: "Blocked by" },
  { id: "relates_to", label: "Relates to", inverse: "Relates to" },
  { id: "duplicates", label: "Duplicates", inverse: "Duplicated by" },
] as const;

export const PALETTE = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899", "#6b7280", "#9ca3af"];
