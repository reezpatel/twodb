// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The boards of the selected spaces with their statuses, labels, types and fields, how many tickets the smart lists have, the settings of the user, and how many notices are new. */
  "tacktick.start": { params: Start; result: Overview; error: never };
  /** Saves the settings of the user: default board, time zone, start of the week, and what they are told about. Send all of them, as `tacktick.start` gave them; the ids are filled in. */
  "tacktick.preference.save": { params: SavePreference; result: null; error: never };
  /** Creates a board in the selected space, with statuses. A board of the mode task also gets types and more statuses. */
  "tacktick.board.create": { params: CreateBoard; result: BoardSetup; error: never };
  /** Changes name, description, color, estimates or order of a board, or puts it into the archive. Send the whole row, as `tacktick.start` gave it. Nothing on an archived board can be changed. */
  "tacktick.board.save": { params: SaveBoard; result: null; error: never };
  /** Moves a board with all its tickets to another space. */
  "tacktick.board.move": { params: MoveBoard; result: null; error: never };
  /** Deletes a board with all its tickets. Cannot be undone, archiving can. Not with an API key. */
  "tacktick.board.delete": { params: DeleteBoard; result: null; error: never };
  /** Adds a status, label, type, field or option of a field to a board, or replaces the one with this id. The caller chooses the id of a new one. Those that are there come from `tacktick.start`. */
  "tacktick.board.save_part": { params: SavePart; result: null; error: never };
  /** Deletes a status, label, type, field or option of a board, and takes it off its tickets. Tickets with a deleted status need another one: name it in `instead`. Cannot be undone. */
  "tacktick.board.delete_part": { params: DeletePart; result: null; error: never };
  /** Lists tickets of one board or of all boards in the selected spaces, with a filter. Tickets are named by `TT-42` or by id; boards by prefix or id; status, type, labels and fields by name or id; people by name, id or `me`. If a name fits several, the error lists them. */
  "tacktick.ticket.list": { params: ListTickets; result: TicketPage; error: never };
  /** One of the smart lists, over all boards of the selected spaces. */
  "tacktick.ticket.smart": { params: SmartList; result: TicketPage; error: never };
  /** All tickets that start, are due or are in progress in these days, for a calendar or timeline. */
  "tacktick.ticket.between": { params: TicketsBetween; result: TicketInfo[]; error: never };
  /** One ticket with its sub-tickets, links to others, checklist, files, addresses, watchers, and the newest comments and activity. */
  "tacktick.ticket.get": { params: GetTicket; result: TicketDetails; error: never };
  /** Creates a ticket. Only board and title are needed; without a status it gets the first one of the board. The labels have to exist. */
  "tacktick.ticket.create": { params: CreateTicket; result: TicketInfo; error: never };
  /** Creates a ticket from one line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is created. */
  "tacktick.ticket.quick": { params: QuickAdd; result: TicketInfo; error: never };
  /** Changes up to 200 tickets at once, all or none: their values, or whether they are in the archive. What is left out stays as it is. A new title is only for a single ticket. If a repeating ticket is done, the next one is created. */
  "tacktick.ticket.change": { params: ChangeTickets; result: TicketInfo[]; error: never };
  /** Puts a ticket somewhere else in the order of its board, and into another status if one is given. */
  "tacktick.ticket.place": { params: PlaceTicket; result: TicketRow; error: never };
  /** Moves a ticket with its sub-tickets to another board, where it gets a new number. Status, type and labels are matched by name, fields too if they are of the same kind. What does not exist there is lost. */
  "tacktick.ticket.to_board": { params: TicketToBoard; result: TicketInfo; error: never };
  /** Deletes tickets for good. Their sub-tickets stay as tickets of their own. To keep them, use `archived` of `tacktick.ticket.change`. */
  "tacktick.ticket.delete": { params: DeleteTickets; result: null; error: never };
  /** Links two tickets, or removes such a link: the first one blocks, relates to or duplicates the other. */
  "tacktick.ticket.link": { params: LinkTickets; result: null; error: never };
  /** Decides whether the user is told about changes of a ticket. */
  "tacktick.ticket.watch": { params: WatchTicket; result: null; error: never };
  /** Adds a line to the checklist of a ticket, or changes, ticks off or removes the one with this id. The caller chooses the id of a new one. */
  "tacktick.ticket.save_item": { params: SaveItem; result: null; error: never };
  /** Adds the address of a web page to a ticket, such as a pull request, or changes or removes the one with this id. The caller chooses the id of a new one. */
  "tacktick.ticket.save_url": { params: SaveUrl; result: null; error: never };
  /** Adds a file to a ticket, renames it or takes it away. After adding, send its content with `kernel.file.upload_link` and `kernel.file.finish`. */
  "tacktick.ticket.attach": { params: Attach; result: null; error: never };
  /** Writes a comment on a ticket, or changes one of the user. Markdown; `@` and a user id mentions somebody. */
  "tacktick.ticket.comment": { params: Comment; result: CommentRow; error: never };
  /** Deletes a comment that the user wrote. Cannot be undone. Ids come from `tacktick.ticket.get`. */
  "tacktick.ticket.delete_comment": { params: DeleteComment; result: null; error: never };
  /** Comments and activity of a ticket, the newest first, page by page. */
  "tacktick.ticket.history": { params: TicketHistory; result: HistoryPage; error: never };
  /** The habits in the selected spaces, of all members, with their check-ins, streaks and whether they are due today. */
  "tacktick.habit.list": { params: ListHabits; result: HabitInfo[]; error: never };
  /** Creates a habit of the user, or replaces the one with this id. A new one needs exactly one selected space. The caller chooses its id. */
  "tacktick.habit.save": { params: SaveHabit; result: null; error: never };
  /** Deletes a habit of the user with all its check-ins. Cannot be undone; `archived` in `tacktick.habit.save` can. */
  "tacktick.habit.delete": { params: DeleteHabit; result: null; error: never };
  /** Checks in once more for a habit of the user on this day, and gives how often it was done that day. */
  "tacktick.habit.check": { params: CheckHabit; result: DayCount; error: never };
  /** What the user was told: assigned tickets, mentions, comments, and what is due. The newest first. */
  "tacktick.notice.list": { params: ListNotices; result: NoticePage; error: never };
  /** Marks notices of the user as seen. */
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

/** Adds a file to a ticket, renames it or takes it away. After adding, send its content with `kernel.file.upload_link` and `kernel.file.finish`. */
export type Attach = {
  file: TicketFileRowInput;
  /** Deletes it. */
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

/** Changes up to 200 tickets at once, all or none: their values, or whether they are in the archive. What is left out stays as it is. A new title is only for a single ticket. If a repeating ticket is done, the next one is created. */
export type ChangeTickets = {
  /** Into the archive, or out of it. */
  archived?: boolean | null;
  /** Names such as `TT-42`, or ids. 1 to 200. */
  tickets: string[];
  title?: string | null;
  values: Values;
};

/** Checks in once more for a habit of the user on this day, and gives how often it was done that day. */
export type CheckHabit = {
  /** `2026-12-31` */
  day: string;
  id: Id<"HabitRow">;
  /** Takes the last check-in of the day back instead. */
  undo: boolean;
};

export type ChecklistItemRow = {
  done: boolean;
  id: Id<"ChecklistItemRow">;
  place: string;
  text: string;
  ticket_id: Id<"TicketRow">;
};

/** Writes a comment on a ticket, or changes one of the user. Markdown; `@` and a user id mentions somebody. */
export type Comment = {
  /** To change one. */
  id?: Id<"CommentRow"> | null;
  /** For a new one. The same id again does nothing. */
  new_id?: Id<"CommentRow"> | null;
  text: string;
  /** Its name such as `TT-42`, or its id. */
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

/** Creates a board in the selected space, with statuses. A board of the mode task also gets types and more statuses. */
export type CreateBoard = {
  /** task, todo. Never changes */
  mode: string;
  name: string;
  /** 2 to 5 letters or digits, `TT` in `TT-42`. No other board may have it, and it never changes */
  prefix: string;
};

/** Creates a ticket. Only board and title are needed; without a status it gets the first one of the board. The labels have to exist. */
export type CreateTicket = {
  /** Its prefix, such as `TT`, or its id. */
  board: string;
  /** The caller may choose it. The same one again creates nothing, so trying again is safe. */
  id?: Id<"TicketRow"> | null;
  /** Lines of its checklist. */
  items: string[];
  title: string;
  values: Values;
};

export type DayCount = {
  count: number;
  day: string;
};

/** Deletes a board with all its tickets. Cannot be undone, archiving can. */
export type DeleteBoard = {
  id: Id<"BoardRow">;
};

/** Deletes a comment that the user wrote. Cannot be undone. Ids come from `tacktick.ticket.get`. */
export type DeleteComment = {
  id: Id<"CommentRow">;
  /** Its name such as `TT-42`, or its id. */
  ticket: string;
};

/** Deletes a habit of the user with all its check-ins. Cannot be undone; `archived` in `tacktick.habit.save` can. */
export type DeleteHabit = {
  id: Id<"HabitRow">;
};

/** Deletes a status, label, type, field or option of a board, and takes it off its tickets. Tickets with a deleted status need another one: name it in `instead`. Cannot be undone. */
export type DeletePart = {
  board: Id<"BoardRow">;
  /** Its name or id */
  id: string;
  /** Only for a status: the one its tickets get */
  instead?: string | null;
  /** status, label, type, field, option */
  kind: string;
};

/** Deletes tickets for good. Their sub-tickets stay as tickets of their own. To keep them, use `archived` of `tacktick.ticket.change`. */
export type DeleteTickets = {
  /** Names such as `TT-42`, or ids. 1 to 200. */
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
  /** Only those in the archive. Otherwise only the others. */
  archived: boolean;
  /** Names, ids or `me`. `none`: nobody. */
  assignee: string[];
  /** Due on this day or later, `2026-12-01` */
  due_first?: string | null;
  /** Due on this day or before. */
  due_last?: string | null;
  /** backlog, todo, doing, done, cancelled */
  kinds: string[];
  labels: string[];
  /** Only the sub-tickets of this one. */
  parent?: string | null;
  /** urgent, high, medium, low, none */
  priority: string[];
  /** xs, s, m, l, xl, xxl, none */
  sizes: string[];
  status: string[];
  /** Words in the title, description or a comment, or a name such as `TT-42`. */
  text?: string | null;
  types: string[];
};

/** One ticket with its sub-tickets, links to others, checklist, files, addresses, watchers, and the newest comments and activity. */
export type GetTicket = {
  /** Its name such as `TT-42`, or its id. */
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

/** Links two tickets, or removes such a link: the first one blocks, relates to or duplicates the other. */
export type LinkTickets = {
  /** blocks, blocked_by, relates, duplicates, duplicated_by */
  kind: string;
  other: string;
  /** Takes the link away. */
  remove: boolean;
  ticket: string;
};

export type ListCount = {
  count: number;
  list: string;
};

/** The habits in the selected spaces, of all members, with their check-ins, streaks and whether they are due today. */
export type ListHabits = {
  /** How many days back to give the check-ins, with today */
  days: number;
  /** `2026-12-31` */
  today: string;
};

/** What the user was told: assigned tickets, mentions, comments, and what is due. The newest first. */
export type ListNotices = {
  /** `next` of the page before. */
  after?: string | null;
  /** 0: 100. At most 500. */
  count: number;
  unseen_only: boolean;
};

/** Lists tickets of one board or of all boards in the selected spaces, with a filter. Tickets are named by `TT-42` or by id; boards by prefix or id; status, type, labels and fields by name or id; people by name, id or `me`. If a name fits several, the error lists them. */
export type ListTickets = {
  /** `next` of the page before. */
  after?: string | null;
  /** Without one, all boards of the selected spaces. */
  board?: string | null;
  /** 0: 100. At most 500. */
  count: number;
  filter: Filter;
  /** place, due, priority, size, created, edited. Empty: place */
  sort: string;
};

/** Moves a board with all its tickets to another space. */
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

/** Puts a ticket somewhere else in the order of its board, and into another status if one is given. */
export type PlaceTicket = {
  /** The ticket before it, on the same board. Without one, it comes first. */
  behind?: string | null;
  /** Its name or id. Without one, it stays. */
  status?: string | null;
  /** Its name such as `TT-42`, or its id. */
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

/** Creates a ticket from one line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is created. */
export type QuickAdd = {
  /** Its prefix or id, if the text names none. Without both, the default board of the user. */
  board?: string | null;
  /** The caller may choose it. The same one again creates nothing, so trying again is safe. */
  id?: Id<"TicketRow"> | null;
  /** Words that are only text, although they look like something: their positions, from 0. */
  plain: number[];
  text: string;
  /** The day where the user is, `2026-12-31` */
  today: string;
};

/** Changes name, description, color, estimates or order of a board, or puts it into the archive. Send the whole row, as `tacktick.start` gave it. Nothing on an archived board can be changed. */
export type SaveBoard = {
  board: BoardRow;
};

/** Creates a habit of the user, or replaces the one with this id. A new one needs exactly one selected space. The caller chooses its id. */
export type SaveHabit = {
  habit: HabitRowInput;
};

/** Adds a line to the checklist of a ticket, or changes, ticks off or removes the one with this id. The caller chooses the id of a new one. */
export type SaveItem = {
  item: ChecklistItemRow;
  /** Deletes it. */
  remove: boolean;
};

/** Adds a status, label, type, field or option of a field to a board, or replaces the one with this id. The caller chooses the id of a new one. Those that are there come from `tacktick.start`. */
export type SavePart = {
  part: Part;
};

/** Saves the settings of the user: default board, time zone, start of the week, and what they are told about. Send all of them, as `tacktick.start` gave them; the ids are filled in. */
export type SavePreference = {
  preference: PreferenceRowInput;
};

/** Adds the address of a web page to a ticket, such as a pull request, or changes or removes the one with this id. The caller chooses the id of a new one. */
export type SaveUrl = {
  /** Deletes it. */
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

/** Marks notices of the user as seen. */
export type SeenNotices = {
  /** Empty: all. */
  ids: Id<"NoticeRow">[];
};

/** One of the smart lists, over all boards of the selected spaces. */
export type SmartList = {
  /** `next` of the page before. */
  after?: string | null;
  /** 0: 100. At most 500. */
  count: number;
  /** today (with overdue), tomorrow, week, month, open, mine, closed */
  list: string;
  /** The day where the user is, `2026-12-31` */
  today: string;
};

/** The boards of the selected spaces with their statuses, labels, types and fields, how many tickets the smart lists have, the settings of the user, and how many notices are new. */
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

/** Comments and activity of a ticket, the newest first, page by page. */
export type TicketHistory = {
  /** `next` of the page before. */
  after?: string | null;
  /** 0: 100. At most 500. */
  count: number;
  /** Its name such as `TT-42`, or its id. */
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

/** Moves a ticket with its sub-tickets to another board, where it gets a new number. Status, type and labels are matched by name, fields too if they are of the same kind. What does not exist there is lost. */
export type TicketToBoard = {
  /** Its prefix or id. */
  board: string;
  /** Its name such as `TT-42`, or its id. */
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

/** All tickets that start, are due or are in progress in these days, for a calendar or timeline. */
export type TicketsBetween = {
  /** Its prefix or id. Without one, all boards of the selected spaces. */
  board?: string | null;
  /** `2026-12-01` */
  first: string;
  /** `2026-12-31`, at most 400 days later. */
  last: string;
};

/** Empty fields stay as they are. `clear` empties fields, by their name here. */
export type Values = {
  /** They have to exist on the board. */
  add_labels: string[];
  /** Name, id or `me`. */
  assignee?: string | null;
  /** Such as `due_on`, `labels` or `fields.Customer`. */
  clear: string[];
  /** Markdown. */
  description?: string | null;
  /** `2026-12-31` */
  due_on?: string | null;
  /** `17:30`. Needs a day. */
  due_time?: string | null;
  fields: NamedValue[];
  /** The estimated time. */
  minutes?: number | null;
  /** Makes it a sub-ticket of this one on the same board. Only one level. */
  parent?: string | null;
  points?: number | null;
  /** urgent, high, medium, low */
  priority?: string | null;
  remove_labels: string[];
  /** RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO` */
  repeats?: string | null;
  /** The next one is counted from: due, done */
  repeats_from?: string | null;
  /** xs, s, m, l, xl, xxl */
  size?: string | null;
  /** `2026-12-31` */
  starts_on?: string | null;
  status?: string | null;
  ticket_type?: string | null;
};

/** Decides whether the user is told about changes of a ticket. */
export type WatchTicket = {
  on: boolean;
  /** Its name such as `TT-42`, or its id. */
  ticket: string;
};
