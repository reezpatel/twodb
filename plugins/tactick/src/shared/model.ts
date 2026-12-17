// Public data shapes shared by the Effect server and the console UI.

export type BoardMode = "task" | "todo";
export type SmartList = "today" | "tomorrow" | "week" | "month" | "all" | "completed";
export type StatusCategory = "backlog" | "todo" | "in_progress" | "done" | "canceled";
export type Priority = "urgent" | "high" | "medium" | "low";
export type LinkRelation = "blocks" | "relates_to" | "duplicates";
export type FieldType = "text" | "number" | "date" | "select" | "checkbox" | "url";

export const STATUS_CATEGORIES = ["backlog", "todo", "in_progress", "done", "canceled"] as const;
export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;
export const LINK_RELATIONS = ["blocks", "relates_to", "duplicates"] as const;
export const FIELD_TYPES = ["text", "number", "date", "select", "checkbox", "url"] as const;

export interface Board {
  id: string;
  workspaceId: string;
  spaceId: string;
  /** Immutable experience; both modes share the same ticket backend. */
  mode: BoardMode;
  /** Immutable, unique ticket prefix, e.g. ENG in ENG-42. */
  prefix: string;
  name: string;
  description: string;
  pointsEstimateEnabled: boolean;
  timeEstimateEnabled: boolean;
  subtasksEnabled: boolean;
  checklistsEnabled: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  ticketCount?: number;
  openTicketCount?: number;
}

export interface SpaceDefaultBoard {
  spaceId: string;
  boardId: string | null;
}
export interface CrossBoardTicket extends Ticket {
  boardPrefix: string;
  boardName: string;
  boardMode: BoardMode;
  spaceId: string;
  statusCategory: StatusCategory;
  statusName: string;
}
export interface SmartListResult {
  items: CrossBoardTicket[];
  counts: Record<SmartList, number>;
}
export type HabitSchedule = "daily" | "weekly" | "interval" | "monthly";
export interface HabitLog {
  id: string;
  habitId: string;
  date: string;
  count: number;
}
export interface Habit {
  id: string;
  spaceId: string;
  name: string;
  color: string | null;
  schedule: HabitSchedule;
  intervalDays: number | null;
  byWeekday: number[] | null;
  targetCount: number;
  goalStreak: number | null;
  logs: HabitLog[];
  streak: number;
  bestStreak: number;
  totalCheckIns: number;
}

export interface Status {
  id: string;
  boardId: string;
  name: string;
  color: string;
  category: StatusCategory;
  position: number;
}
export interface TicketType {
  id: string;
  boardId: string;
  name: string;
  icon: string;
  color: string;
  position: number;
}
export interface LabelGroup {
  id: string;
  boardId: string;
  name: string;
  position: number;
}
export interface Label {
  id: string;
  boardId: string;
  groupId: string | null;
  name: string;
  color: string;
}
export interface FieldOption {
  id: string;
  fieldId: string;
  label: string;
  color: string;
  position: number;
}
export interface CustomField {
  id: string;
  boardId: string;
  name: string;
  type: FieldType;
  position: number;
  options: FieldOption[];
}
export interface BoardConfig {
  statuses: Status[];
  ticketTypes: TicketType[];
  labelGroups: LabelGroup[];
  labels: Label[];
  customFields: CustomField[];
}

export interface Ticket {
  id: string;
  boardId: string;
  identifier: string;
  sequenceNumber: number;
  typeId: string | null;
  statusId: string;
  parentId: string | null;
  assigneeUserId: string | null;
  title: string;
  description: string;
  priority: Priority | null;
  estimatePoints: number | null;
  estimateMinutes: number | null;
  startDate: string | null;
  dueDate: string | null;
  recurrenceRule: string | null;
  position: number;
  archivedAt: string | null;
  labelIds: string[];
  subtaskCount: number;
  subtaskDoneCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface TicketRef {
  id: string;
  identifier: string;
  title: string;
  statusCategory?: StatusCategory;
  statusName?: string;
}
export interface ChecklistItem {
  id: string;
  checklistId: string;
  text: string;
  done: boolean;
  position: number;
}
export interface Checklist {
  id: string;
  ticketId: string;
  title: string;
  position: number;
  items: ChecklistItem[];
}
export interface DevLink {
  id: string;
  ticketId: string;
  provider: string;
  kind: string;
  url: string;
  title: string;
  state: "open" | "draft" | "merged" | "closed";
  ciState: "pending" | "success" | "failure" | null;
  createdAt: string;
  updatedAt: string;
}
export interface Attachment {
  id: string;
  ticketId: string;
  fileName: string;
  contentType: string;
  size: number;
  uploadedBy: string | null;
  createdAt: string;
}
export interface Comment {
  id: string;
  ticketId: string;
  userId: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}
export interface Activity {
  id: string;
  ticketId: string;
  userId: string | null;
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}
export interface TicketDetail extends Ticket {
  boardPrefix: string;
  parent: TicketRef | null;
  subtasks: Ticket[];
  links: { id: string; relation: LinkRelation; direction: "outgoing" | "incoming"; ticket: TicketRef | null }[];
  devLinks: DevLink[];
  checklists: Checklist[];
  watcherUserIds: string[];
  attachments: Attachment[];
  fieldValues: Record<string, unknown>;
  comments: Comment[];
}

/** Comma-separated values in a filter mean OR; different dimensions are ANDed. */
export interface TicketFilters {
  statusId?: string;
  statusCategory?: string;
  assigneeUserId?: string;
  priority?: string;
  typeId?: string;
  labelId?: string;
  parentId?: string;
  q?: string;
  dueBefore?: string;
  dueAfter?: string;
  archived?: boolean;
}
export type Layout = "table" | "board" | "timeline";
export type GroupBy = "status" | "assignee" | "priority" | "type";

export interface Member {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
}
