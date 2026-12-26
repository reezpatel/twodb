// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Everything the menus need, in one call. */
  "tacktick.start": { params: Start; result: Overview; error: never };
  "tacktick.preference.save": { params: SavePreference; result: null; error: never };
  /** Comes with statuses, and a task board also with types. */
  "tacktick.board.create": { params: CreateBoard; result: BoardSetup; error: never };
  /** Name, description, color, estimates, order, archive. */
  "tacktick.board.save": { params: SaveBoard; result: null; error: never };
  /** To another space, with all its tickets. */
  "tacktick.board.move": { params: MoveBoard; result: null; error: never };
  /** With all its tickets. Cannot be undone, archiving can. Not with an API key. */
  "tacktick.board.delete": { params: DeleteBoard; result: null; error: never };
  /** Creates or changes one. */
  "tacktick.board.save_part": { params: SavePart; result: null; error: never };
  /** A status can only go if its tickets get another one. */
  "tacktick.board.delete_part": { params: DeletePart; result: null; error: never };
  /** Tickets are named by `TT-42` or by id; boards by prefix or id; status, type, labels and fields by name or id; people by name, id or `me`. If a name fits several, the error lists them. */
  "tacktick.ticket.list": { params: ListTickets; result: TicketPage; error: never };
  /** today (with overdue), tomorrow, week, month, open, mine, closed: over all boards of the selected spaces. */
  "tacktick.ticket.smart": { params: SmartList; result: TicketPage; error: never };
  /** All that touch these days, for calendar and timeline. */
  "tacktick.ticket.between": { params: TicketsBetween; result: TicketInfo[]; error: never };
  "tacktick.ticket.get": { params: GetTicket; result: TicketDetails; error: never };
  /** Only board and title are needed. */
  "tacktick.ticket.create": { params: CreateTicket; result: TicketInfo; error: never };
  /** One line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is created. */
  "tacktick.ticket.quick": { params: QuickAdd; result: TicketInfo; error: never };
  /** Up to 200 at once. All or none. */
  "tacktick.ticket.change": { params: ChangeTickets; result: TicketInfo[]; error: never };
  /** Dragging: into a status, behind another ticket, or to the start. */
  "tacktick.ticket.place": { params: PlaceTicket; result: TicketRow; error: never };
  /** Gets a new number there. Status, type and labels are matched by name, fields too if they are of the same kind. */
  "tacktick.ticket.to_board": { params: TicketToBoard; result: TicketInfo; error: never };
  "tacktick.ticket.delete": { params: DeleteTickets; result: null; error: never };
  /** kind: blocks, relates, duplicates */
  "tacktick.ticket.link": { params: LinkTickets; result: null; error: never };
  "tacktick.ticket.watch": { params: WatchTicket; result: null; error: never };
  "tacktick.ticket.save_item": { params: SaveItem; result: null; error: never };
  "tacktick.ticket.save_url": { params: SaveUrl; result: null; error: never };
  /** Then send the file with `kernel.file.upload_link` and `kernel.file.finish`. */
  "tacktick.ticket.attach": { params: Attach; result: null; error: never };
  "tacktick.ticket.comment": { params: Comment; result: CommentRow; error: never };
  "tacktick.ticket.delete_comment": { params: DeleteComment; result: null; error: never };
  /** Older comments and activity. */
  "tacktick.ticket.history": { params: TicketHistory; result: HistoryPage; error: never };
  "tacktick.habit.list": { params: ListHabits; result: HabitInfo[]; error: never };
  "tacktick.habit.save": { params: SaveHabit; result: null; error: never };
  "tacktick.habit.delete": { params: DeleteHabit; result: null; error: never };
  /** `undo` takes the last one of the day back. */
  "tacktick.habit.check": { params: CheckHabit; result: DayCount; error: never };
  "tacktick.notice.list": { params: ListNotices; result: NoticePage; error: never };
  /** Without ids, all. */
  "tacktick.notice.seen": { params: SeenNotices; result: null; error: never };
}

/** Available offline. */
export interface Tables {
  "tacktick.board": BoardRow;
  "tacktick.status": StatusRow;
  "tacktick.label": LabelRow;
  "tacktick.ticket_type": TicketTypeRow;
  "tacktick.field": FieldRow;
  "tacktick.field_option": FieldOptionRow;
  "tacktick.ticket": TicketRow;
  "tacktick.ticket_label": TicketLabelRow;
  "tacktick.ticket_field": TicketFieldRow;
  "tacktick.ticket_link": TicketLinkRow;
  "tacktick.checklist_item": ChecklistItemRow;
  "tacktick.ticket_file": TicketFileRow;
  "tacktick.ticket_url": TicketUrlRow;
  "tacktick.ticket_watcher": TicketWatcherRow;
  "tacktick.comment": CommentRow;
  "tacktick.activity": ActivityRow;
  "tacktick.habit": HabitRow;
  "tacktick.habit_check": HabitCheckRow;
  "tacktick.notice": NoticeRow;
  "tacktick.preference": PreferenceRow;
}

/** What happened to a ticket. Only the server writes it. Apps keep the last 90 days. */
export type ActivityRow = {
  /** created, changed, commented, moved, deleted */
  action: string;
  at: number;
  automatic: boolean;
  changes: FieldChange[];
  id: Id<"ActivityRow">;
  ticket_id: Id<"TicketRow">;
  user_id: Id<"User"> | null;
};

/** Then send the file with `kernel.file.upload_link` and `kernel.file.finish`. */
export type Attach = {
  file: TicketFileRowInput;
  remove: boolean;
};

/** In exactly one space. A todo board uses the same tables and hides most of it. */
export type BoardRow = {
  archived: boolean;
  color: string;
  created_at: number;
  created_by: Id<"User">;
  description: string;
  id: Id<"BoardRow">;
  /** task, todo. Never changes. */
  mode: string;
  name: string;
  place: string;
  /** Which estimates the board shows. Any of them, also several. */
  points: boolean;
  /** `TT` in `TT-42`. Never changes. If two boards got the same one offline, the server adds a digit to the second. */
  prefix: string;
  sizes: boolean;
  times: boolean;
};

/** A board with everything that can be chosen in it. */
export type BoardSetup = {
  board: BoardRow;
  fields: FieldRow[];
  labels: LabelRow[];
  open: number;
  options: FieldOptionRow[];
  space: Id<"Space">;
  statuses: StatusRow[];
  types: TicketTypeRow[];
};

/** Up to 200 at once. All or none. */
export type ChangeTickets = {
  archived?: boolean | null;
  tickets: string[];
  title?: string | null;
  values: Values;
};

/** `undo` takes the last one of the day back. */
export type CheckHabit = {
  day: string;
  id: Id<"HabitRow">;
  undo: boolean;
};

export type ChecklistItemRow = {
  done: boolean;
  id: Id<"ChecklistItemRow">;
  place: string;
  text: string;
  ticket_id: Id<"TicketRow">;
};

export type Comment = {
  /** To change one. */
  id?: Id<"CommentRow"> | null;
  /** For a new one. The same id again does nothing. */
  new_id?: Id<"CommentRow"> | null;
  text: string;
  ticket: string;
};

export type CommentRow = {
  author_id: Id<"User">;
  /** Server: it came from an API key or an agent, not from the person. */
  automatic: boolean;
  created_at: number;
  edited_at: number | null;
  id: Id<"CommentRow">;
  /** Markdown. `@` and a user id mentions somebody. */
  text: string;
  ticket_id: Id<"TicketRow">;
};

/** Comes with statuses, and a task board also with types. */
export type CreateBoard = {
  /** task, todo */
  mode: string;
  name: string;
  /** 2 to 5 letters or digits */
  prefix: string;
};

/** Only board and title are needed. */
export type CreateTicket = {
  board: string;
  /** The caller may choose it. The same one again creates nothing, so trying again is safe. */
  id?: Id<"TicketRow"> | null;
  items: string[];
  title: string;
  values: Values;
};

export type DayCount = {
  count: number;
  day: string;
};

/** With all its tickets. Cannot be undone, archiving can. */
export type DeleteBoard = {
  id: Id<"BoardRow">;
};

export type DeleteComment = {
  id: Id<"CommentRow">;
  ticket: string;
};

export type DeleteHabit = {
  id: Id<"HabitRow">;
};

/** A status can only go if its tickets get another one. */
export type DeletePart = {
  board: Id<"BoardRow">;
  id: string;
  instead?: string | null;
  /** status, label, type, field, option */
  kind: string;
};

export type DeleteTickets = {
  tickets: string[];
};

export type FieldChange = {
  field: string;
  new: string | null;
  old: string | null;
};

/** For fields of the kind `choice`. */
export type FieldOptionRow = {
  board_id: Id<"BoardRow">;
  color: string;
  field_id: Id<"FieldRow">;
  id: Id<"FieldOptionRow">;
  name: string;
  place: string;
};

/** A field the board adds to its tickets. */
export type FieldRow = {
  board_id: Id<"BoardRow">;
  id: Id<"FieldRow">;
  /** text, number, day, choice, checkbox, link. Never changes. */
  kind: string;
  name: string;
  place: string;
};

export type FieldValue = ({
  Text: {
    text: string;
  };
} | {
  Number: {
    number: number;
  };
} | {
  Day: {
    day: string;
  };
} | {
  Choice: {
    option: Id<"FieldOptionRow">;
  };
} | {
  Checkbox: {
    on: boolean;
  };
} | {
  Link: {
    url: string;
  };
});

/** Several values in one field: any of them. Several fields: all of them. */
export type Filter = {
  archived: boolean;
  assignee: string[];
  due_first?: string | null;
  due_last?: string | null;
  /** backlog, todo, doing, done, cancelled */
  kinds: string[];
  labels: string[];
  parent?: string | null;
  priority: string[];
  sizes: string[];
  status: string[];
  text?: string | null;
  types: string[];
};

export type GetTicket = {
  ticket: string;
};

/** One check-in. Taking it back deletes it. A row each, so two offline devices both count. */
export type HabitCheckRow = {
  at: number;
  /** `2026-12-31` */
  day: string;
  habit_id: Id<"HabitRow">;
  id: Id<"HabitCheckRow">;
};

export type HabitInfo = {
  best_streak: number;
  days: DayCount[];
  due_today: boolean;
  habit: HabitRow;
  streak: number;
  total: number;
};

/** Everybody sees it, only the owner changes it. */
export type HabitRow = {
  archived: boolean;
  color: string;
  goal_streak: number | null;
  id: Id<"HabitRow">;
  name: string;
  owner_id: Id<"User">;
  place: string;
  /** `07:30` */
  remind_at: string | null;
  schedule: Schedule;
  starts_on: string;
  /** How often on one day. */
  target: number;
};

/** Everybody sees it, only the owner changes it. */
export type HabitRowInput = {
  archived: boolean;
  color: string;
  goal_streak?: number | null;
  id: Id<"HabitRow">;
  name: string;
  owner_id: Id<"User">;
  place: string;
  /** `07:30` */
  remind_at?: string | null;
  schedule: Schedule;
  starts_on: string;
  /** How often on one day. */
  target: number;
};

export type HistoryPage = {
  activity: ActivityRow[];
  comments: CommentRow[];
  next: string | null;
};

export type LabelRow = {
  board_id: Id<"BoardRow">;
  color: string;
  id: Id<"LabelRow">;
  name: string;
};

export type LinkInfo = {
  /** blocks, blocked_by, relates, duplicates, duplicated_by */
  kind: string;
  ticket: TicketInfo;
};

/** kind: blocks, relates, duplicates */
export type LinkTickets = {
  kind: string;
  other: string;
  remove: boolean;
  ticket: string;
};

export type ListCount = {
  count: number;
  list: string;
};

export type ListHabits = {
  /** How far back to give the days */
  days: number;
  /** `2026-12-31` */
  today: string;
};

export type ListNotices = {
  after?: string | null;
  count: number;
  unseen_only: boolean;
};

/** Tickets are named by `TT-42` or by id; boards by prefix or id; status, type, labels and fields by name or id; people by name, id or `me`. If a name fits several, the error lists them. */
export type ListTickets = {
  after?: string | null;
  /** Without one, all boards of the selected spaces. */
  board?: string | null;
  count: number;
  filter: Filter;
  /** place, due, priority, size, created, edited */
  sort: string;
};

/** To another space, with all its tickets. */
export type MoveBoard = {
  id: Id<"BoardRow">;
  space: Id<"Space">;
};

export type NamedValue = {
  field: string;
  value: FieldValue;
};

export type NoticePage = {
  next: string | null;
  notices: NoticeRow[];
};

/** Something the user should know. The server writes it, the user marks it as seen. */
export type NoticeRow = {
  at: number;
  by_user: Id<"User"> | null;
  habit_id: Id<"HabitRow"> | null;
  /** `Id::derived`, so nothing is told twice. */
  id: Id<"NoticeRow">;
  /** assigned, mentioned, commented, closed, due, habit */
  kind: string;
  owner_id: Id<"User">;
  seen: boolean;
  text: string;
  ticket_id: Id<"TicketRow"> | null;
};

export type Overview = {
  boards: BoardSetup[];
  counts: ListCount[];
  preference: (PreferenceRow | null);
  unseen: number;
};

export type Part = ({
  Status: {
    row: StatusRow;
  };
} | {
  Label: {
    row: LabelRow;
  };
} | {
  Type: {
    row: TicketTypeRow;
  };
} | {
  Field: {
    row: FieldRow;
  };
} | {
  Option: {
    row: FieldOptionRow;
  };
});

/** Dragging: into a status, behind another ticket, or to the start. */
export type PlaceTicket = {
  behind?: string | null;
  status?: string | null;
  ticket: string;
};

export type PreferenceRow = {
  /** Where quick-add puts tickets if the text names no board. */
  default_board: Id<"BoardRow"> | null;
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  /** When to tell what is due today, `08:00`. Without one, not at all. */
  morning: string | null;
  notify_assigned: boolean;
  notify_comments: boolean;
  owner_id: Id<"User">;
  time_zone: string;
  /** monday, sunday */
  week_starts: string;
};

export type PreferenceRowInput = {
  /** Where quick-add puts tickets if the text names no board. */
  default_board?: Id<"BoardRow"> | null;
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  /** When to tell what is due today, `08:00`. Without one, not at all. */
  morning?: string | null;
  notify_assigned: boolean;
  notify_comments: boolean;
  owner_id: Id<"User">;
  time_zone: string;
  /** monday, sunday */
  week_starts: string;
};

/** One line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is created. */
export type QuickAdd = {
  /** If the text names none. Otherwise the default board of the user. */
  board?: string | null;
  /** As in `CreateTicket`. */
  id?: Id<"TicketRow"> | null;
  /** Words that are only text, although they look like something: their positions, from 0. */
  plain: number[];
  text: string;
  /** The day where the user is, `2026-12-31` */
  today: string;
};

/** Name, description, color, estimates, order, archive. */
export type SaveBoard = {
  board: BoardRow;
};

export type SaveHabit = {
  habit: HabitRowInput;
};

export type SaveItem = {
  item: ChecklistItemRow;
  remove: boolean;
};

/** Creates or changes one. */
export type SavePart = {
  part: Part;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

export type SaveUrl = {
  remove: boolean;
  url: TicketUrlRow;
};

export type Schedule = ("Daily" | {
  Weekdays: {
    days: number[];
  };
} | {
  TimesAWeek: {
    times: number;
  };
} | {
  Every: {
    days: number;
  };
} | {
  Monthly: {
    day: number;
  };
});

/** Without ids, all. */
export type SeenNotices = {
  ids: Id<"NoticeRow">[];
};

/** today (with overdue), tomorrow, week, month, open, mine, closed: over all boards of the selected spaces. */
export type SmartList = {
  after?: string | null;
  count: number;
  list: string;
  /** The day where the user is, `2026-12-31` */
  today: string;
};

/** Everything the menus need, in one call. */
export type Start = Record<string, never>;

/** A column of the board. */
export type StatusRow = {
  board_id: Id<"BoardRow">;
  color: string;
  id: Id<"StatusRow">;
  /** backlog, todo, doing, done, cancelled. What it means on every board. */
  kind: string;
  name: string;
  place: string;
};

export type TicketDetails = {
  activity: ActivityRow[];
  /** The newest 50. */
  comments: CommentRow[];
  files: TicketFileRow[];
  info: TicketInfo;
  items: ChecklistItemRow[];
  links: LinkInfo[];
  parent: (TicketInfo | null);
  subtickets: TicketInfo[];
  urls: TicketUrlRow[];
  watchers: Id<"User">[];
};

export type TicketFieldRow = {
  field_id: Id<"FieldRow">;
  ticket_id: Id<"TicketRow">;
  value: (FieldValue | null);
};

export type TicketFileRow = {
  added_at: number;
  added_by: Id<"User">;
  file: Id<"File"> | null;
  id: Id<"TicketFileRow">;
  kind: string;
  name: string;
  size: number;
  ticket_id: Id<"TicketRow">;
};

export type TicketFileRowInput = {
  added_at: number;
  added_by: Id<"User">;
  file?: Id<"File"> | null;
  id: Id<"TicketFileRow">;
  kind: string;
  name: string;
  size: number;
  ticket_id: Id<"TicketRow">;
};

/** Older comments and activity. */
export type TicketHistory = {
  after?: string | null;
  count: number;
  ticket: string;
};

/** A ticket as lists and columns show it. */
export type TicketInfo = {
  /** By a ticket that is not closed yet. */
  blocked: boolean;
  board: string;
  comments: number;
  fields: TicketFieldRow[];
  files: number;
  items: number;
  items_done: number;
  kind: string;
  labels: Id<"LabelRow">[];
  /** `TT-42` */
  name: string | null;
  status: string;
  subtickets: number;
  subtickets_done: number;
  ticket: TicketRow;
};

export type TicketLabelRow = {
  label_id: Id<"LabelRow">;
  ticket_id: Id<"TicketRow">;
};

/** This ticket blocks, relates to or duplicates the other one. */
export type TicketLinkRow = {
  /** blocks, relates, duplicates */
  kind: string;
  other_id: Id<"TicketRow">;
  ticket_id: Id<"TicketRow">;
};

export type TicketPage = {
  next: string | null;
  tickets: TicketInfo[];
};

export type TicketRow = {
  archived: boolean;
  assignee_id: Id<"User"> | null;
  /** Changed only by `tacktick.ticket.to_board`. */
  board_id: Id<"BoardRow">;
  /** Server: when it got a status of the kind done or cancelled. */
  closed_at: number | null;
  created_at: number;
  created_by: Id<"User">;
  /** Markdown. */
  description: string;
  due_on: string | null;
  due_time: string | null;
  edited_at: number;
  id: Id<"TicketRow">;
  minutes: number | null;
  /** 42 in `TT-42`. Server: a ticket made offline has none until it is synced. */
  number: number | null;
  /** Makes it a sub-ticket. Only one level. */
  parent_id: Id<"TicketRow"> | null;
  /** Text that sorts between its neighbours, so moving a ticket changes one row. */
  place: string;
  points: number | null;
  /** urgent, high, medium, low */
  priority: string | null;
  /** RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO` */
  repeats: string | null;
  /** Counted from: due, done */
  repeats_from: string;
  /** xs, s, m, l, xl, xxl */
  size: string | null;
  /** Days are text such as `2026-12-31`, times such as `17:30`. */
  starts_on: string | null;
  status_id: Id<"StatusRow">;
  title: string;
  type_id: Id<"TicketTypeRow"> | null;
};

/** Gets a new number there. Status, type and labels are matched by name, fields too if they are of the same kind. */
export type TicketToBoard = {
  board: string;
  ticket: string;
};

/** Such as Bug or Feature. */
export type TicketTypeRow = {
  board_id: Id<"BoardRow">;
  color: string;
  icon: string;
  id: Id<"TicketTypeRow">;
  name: string;
  place: string;
};

/** An address on the web, such as a pull request. */
export type TicketUrlRow = {
  id: Id<"TicketUrlRow">;
  ticket_id: Id<"TicketRow">;
  title: string;
  url: string;
};

/** Who is told about changes. */
export type TicketWatcherRow = {
  ticket_id: Id<"TicketRow">;
  user_id: Id<"User">;
};

/** All that touch these days, for calendar and timeline. */
export type TicketsBetween = {
  board?: string | null;
  first: string;
  last: string;
};

/** Empty fields stay as they are. `clear` empties fields, by their name here. */
export type Values = {
  add_labels: string[];
  assignee?: string | null;
  clear: string[];
  description?: string | null;
  due_on?: string | null;
  due_time?: string | null;
  fields: NamedValue[];
  minutes?: number | null;
  parent?: string | null;
  points?: number | null;
  priority?: string | null;
  remove_labels: string[];
  repeats?: string | null;
  repeats_from?: string | null;
  /** xs, s, m, l, xl, xxl */
  size?: string | null;
  starts_on?: string | null;
  status?: string | null;
  ticket_type?: string | null;
};

export type WatchTicket = {
  on: boolean;
  ticket: string;
};
