import type { ReactNode } from "react";

export type Priority = "low" | "medium" | "high" | "urgent" | null;
export type BoardMode = "task" | "todo";

export interface Board {
  id: string;
  name: string;
  prefix: string;
  color: string;
  mode: BoardMode;
  description: string;
  archived?: boolean;
}

export interface Subtask { id: string; title: string; done: boolean }

export interface Ticket {
  id: string;
  board: string;
  number: number;
  title: string;
  status: string;
  type: string;
  labels: string[];
  priority: Priority;
  assignee: string;
  estimate: string;
  start: string | null;
  due: string | null;
  time?: string;
  done: boolean;
  archived?: boolean;
  description: string;
  subtasks: number;
  subtasksDone: number;
  checklist: number;
  checklistDone: number;
  comments: number;
  attachments: number;
  repeating?: string;
  blocked?: string;
  items?: Subtask[];
}

export interface Habit {
  id: string;
  name: string;
  owner: string;
  schedule: string;
  color: string;
  count: number;
  target: number;
  checked: number;
  streak: number;
  best: number;
  goal: number;
  reminder?: string;
  paused?: boolean;
}

export interface Notice {
  id: string;
  text: string;
  detail: string;
  time: string;
  person?: string;
  kind: "mention" | "assigned" | "habit" | "due";
  unread: boolean;
  ticket?: string;
  habit?: string;
}

export interface ScreenProps {
  page: string;
  state: string | null;
  dialog: string | null;
  query: URLSearchParams;
  tickets: Ticket[];
  selected: string[];
  go: (path: string) => void;
  openTicket: (ticket: string | null) => void;
  openDialog: (dialog: string | null) => void;
  setQuery: (values: Record<string, string | null>) => void;
  toggleDone: (id: string) => void;
  moveTicket: (id: string, status: string) => void;
  reorderTodos: (id: string, before: string | null, scope: "board" | "person") => void;
  updateTodo: (id: string, change: Partial<Pick<Ticket, "title" | "description" | "items" | "done">>) => void;
  toggleSelected: (id: string) => void;
  toast: (message: string, tone?: "success" | "error" | "info") => void;
  detailsOpen?: boolean;
  onDetailsOpenChange?: (open: boolean) => void;
  onBack?: () => void;
}

export interface PagePart {
  title: string;
  tickets: Ticket[];
  late?: boolean;
}

export interface TicketVisual {
  icon: ReactNode;
  tags: ReactNode;
  marks: ReactNode;
  when: ReactNode;
  end: ReactNode;
}
