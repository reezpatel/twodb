//! What programs can ask, and what is told to other plugins.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

/// The boards of the selected spaces with their statuses, labels, types and fields, how many tickets the smart lists have, the
/// settings of the user, and how many notices are new.
#[method("tacktick.start", public, tool = "read")]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview {
    pub boards: Vec<BoardSetup>,
    pub counts: Vec<ListCount>,
    pub preference: Option<PreferenceRow>,
    pub unseen: u32,
}
/// A board with everything that can be chosen in it.
#[data]
pub struct BoardSetup {
    pub board: BoardRow,
    pub space: SpaceId,
    pub statuses: Vec<StatusRow>,
    pub labels: Vec<LabelRow>,
    pub types: Vec<TicketTypeRow>,
    pub fields: Vec<FieldRow>,
    pub options: Vec<FieldOptionRow>,
    pub open: u32,
}
#[data]
pub struct ListCount { pub list: String, pub count: u32 }

/// Saves the settings of the user: default board, time zone, start of the week, and what they are told about. Send all of them,
/// as `tacktick.start` gave them; the ids are filled in.
#[method("tacktick.preference.save", public, spaces = "none")]
pub struct SavePreference { pub preference: PreferenceRow }
impl Returns for SavePreference { type Output = (); type Error = Error; }

/// Creates a board in the selected space, with statuses. A board of the mode task also gets types and more statuses.
#[method("tacktick.board.create", public, spaces = "single")]
pub struct CreateBoard { pub name: String, /** 2 to 5 letters or digits, `TT` in `TT-42`. No other board may have it, and it never changes */ pub prefix: String, /** task, todo. Never changes */ pub mode: String }
impl Returns for CreateBoard { type Output = BoardSetup; type Error = Error; }

/// Changes name, description, color, estimates or order of a board, or puts it into the archive. Send the whole row, as
/// `tacktick.start` gave it. Nothing on an archived board can be changed.
#[method("tacktick.board.save", public, spaces = "none")]
pub struct SaveBoard { pub board: BoardRow }
impl Returns for SaveBoard { type Output = (); type Error = Error; }

/// Moves a board with all its tickets to another space.
#[method("tacktick.board.move", public, spaces = "none")]
pub struct MoveBoard { pub id: Id<BoardRow>, pub space: SpaceId }
impl Returns for MoveBoard { type Output = (); type Error = Error; }

/// Deletes a board with all its tickets. Cannot be undone, archiving can.
#[method("tacktick.board.delete", public, interactive_only, spaces = "none")]
pub struct DeleteBoard { pub id: Id<BoardRow> }
impl Returns for DeleteBoard { type Output = (); type Error = Error; }

/// Adds a status, label, type, field or option of a field to a board, or replaces the one with this id. The caller chooses the
/// id of a new one. Those that are there come from `tacktick.start`.
#[method("tacktick.board.save_part", public, spaces = "none")]
pub struct SavePart { pub part: Part }
impl Returns for SavePart { type Output = (); type Error = Error; }
#[data]
pub enum Part { Status { row: StatusRow }, Label { row: LabelRow }, Type { row: TicketTypeRow }, Field { row: FieldRow }, Option { row: FieldOptionRow } }

/// Deletes a status, label, type, field or option of a board, and takes it off its tickets. Tickets with a deleted status need
/// another one: name it in `instead`. Cannot be undone.
#[method("tacktick.board.delete_part", public, spaces = "none")]
pub struct DeletePart { pub board: Id<BoardRow>, /** status, label, type, field, option */ pub kind: String, /** Its name or id */ pub id: String, /** Only for a status: the one its tickets get */ pub instead: Option<String> }
impl Returns for DeletePart { type Output = (); type Error = Error; }

/// Lists tickets of one board or of all boards in the selected spaces, with a filter. Tickets are named by `TT-42` or by id;
/// boards by prefix or id; status, type, labels and fields by name or id; people by name, id or `me`. If a name fits several,
/// the error lists them.
#[method("tacktick.ticket.list", public, tool = "read")]
pub struct ListTickets {
    /// Without one, all boards of the selected spaces.
    pub board: Option<String>,
    pub filter: Filter,
    /// place, due, priority, size, created, edited. Empty: place
    pub sort: String,
    /// `next` of the page before.
    pub after: Option<String>,
    /// 0: 100. At most 500.
    pub count: u32,
}
impl Returns for ListTickets { type Output = TicketPage; type Error = Error; }
/// Several values in one field: any of them. Several fields: all of them.
#[data]
#[derive(Default)]
pub struct Filter {
    /// Words in the title, description or a comment, or a name such as `TT-42`.
    pub text: Option<String>,
    pub status: Vec<String>,
    /// backlog, todo, doing, done, cancelled
    pub kinds: Vec<String>,
    /// Names, ids or `me`. `none`: nobody.
    pub assignee: Vec<String>,
    /// urgent, high, medium, low, none
    pub priority: Vec<String>,
    /// xs, s, m, l, xl, xxl, none
    pub sizes: Vec<String>,
    pub types: Vec<String>,
    pub labels: Vec<String>,
    /// Only the sub-tickets of this one.
    pub parent: Option<String>,
    /// Due on this day or later, `2026-12-01`
    pub due_first: Option<String>,
    /// Due on this day or before.
    pub due_last: Option<String>,
    /// Only those in the archive. Otherwise only the others.
    pub archived: bool,
}
#[data]
pub struct TicketPage { pub tickets: Vec<TicketInfo>, pub next: Option<String> }
/// A ticket as lists and columns show it.
#[data]
pub struct TicketInfo {
    pub ticket: TicketRow,
    /// `TT-42`
    pub name: Option<String>,
    pub board: String,
    pub status: String,
    pub kind: String,
    pub labels: Vec<Id<LabelRow>>,
    pub fields: Vec<TicketFieldRow>,
    pub subtickets: u32,
    pub subtickets_done: u32,
    pub items: u32,
    pub items_done: u32,
    pub comments: u32,
    pub files: u32,
    /// By a ticket that is not closed yet.
    pub blocked: bool,
}

/// One of the smart lists, over all boards of the selected spaces.
#[method("tacktick.ticket.smart", public, tool = "read")]
pub struct SmartList { /** today (with overdue), tomorrow, week, month, open, mine, closed */ pub list: String, /** The day where the user is, `2026-12-31` */ pub today: String, /** `next` of the page before. */ pub after: Option<String>, /** 0: 100. At most 500. */ pub count: u32 }
impl Returns for SmartList { type Output = TicketPage; type Error = Error; }

/// All tickets that start, are due or are in progress in these days, for a calendar or timeline.
#[method("tacktick.ticket.between", public, tool = "read")]
pub struct TicketsBetween { /** Its prefix or id. Without one, all boards of the selected spaces. */ pub board: Option<String>, /** `2026-12-01` */ pub first: String, /** `2026-12-31`, at most 400 days later. */ pub last: String }
impl Returns for TicketsBetween { type Output = Vec<TicketInfo>; type Error = Error; }

/// One ticket with its sub-tickets, links to others, checklist, files, addresses, watchers, and the newest comments and
/// activity.
#[method("tacktick.ticket.get", public, spaces = "none", tool = "read")]
pub struct GetTicket { /** Its name such as `TT-42`, or its id. */ pub ticket: String }
impl Returns for GetTicket { type Output = TicketDetails; type Error = Error; }
#[data]
pub struct TicketDetails {
    pub info: TicketInfo,
    pub parent: Option<TicketInfo>,
    pub subtickets: Vec<TicketInfo>,
    pub links: Vec<LinkInfo>,
    pub items: Vec<ChecklistItemRow>,
    pub files: Vec<TicketFileRow>,
    pub urls: Vec<TicketUrlRow>,
    pub watchers: Vec<UserId>,
    /// The newest 50.
    pub comments: Vec<CommentRow>,
    pub activity: Vec<ActivityRow>,
}
#[data]
pub struct LinkInfo { /** blocks, blocked_by, relates, duplicates, duplicated_by */ pub kind: String, pub ticket: TicketInfo }

/// Creates a ticket. Only board and title are needed; without a status it gets the first one of the board. The labels have to
/// exist.
#[method("tacktick.ticket.create", public, spaces = "none")]
pub struct CreateTicket {
    /// The caller may choose it. The same one again creates nothing, so trying again is safe.
    pub id: Option<Id<TicketRow>>,
    /// Its prefix, such as `TT`, or its id.
    pub board: String,
    pub title: String,
    pub values: Values,
    /// Lines of its checklist.
    pub items: Vec<String>,
}
impl Returns for CreateTicket { type Output = TicketInfo; type Error = Error; }
/// Empty fields stay as they are. `clear` empties fields, by their name here.
#[data]
#[derive(Default)]
pub struct Values {
    /// Markdown.
    pub description: Option<String>,
    pub status: Option<String>,
    pub ticket_type: Option<String>,
    /// Makes it a sub-ticket of this one on the same board. Only one level.
    pub parent: Option<String>,
    /// Name, id or `me`.
    pub assignee: Option<String>,
    /// urgent, high, medium, low
    pub priority: Option<String>,
    pub points: Option<f64>,
    /// The estimated time.
    pub minutes: Option<i64>,
    /// xs, s, m, l, xl, xxl
    pub size: Option<String>,
    /// `2026-12-31`
    pub starts_on: Option<String>,
    /// `2026-12-31`
    pub due_on: Option<String>,
    /// `17:30`. Needs a day.
    pub due_time: Option<String>,
    /// RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO`
    pub repeats: Option<String>,
    /// The next one is counted from: due, done
    pub repeats_from: Option<String>,
    /// They have to exist on the board.
    pub add_labels: Vec<String>,
    pub remove_labels: Vec<String>,
    pub fields: Vec<NamedValue>,
    /// Such as `due_on`, `labels` or `fields.Customer`.
    pub clear: Vec<String>,
}
#[data]
pub struct NamedValue { pub field: String, pub value: FieldValue }

/// Creates a ticket from one line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is
/// created.
#[method("tacktick.ticket.quick", public, spaces = "none")]
pub struct QuickAdd {
    /// The caller may choose it. The same one again creates nothing, so trying again is safe.
    pub id: Option<Id<TicketRow>>,
    pub text: String,
    /// The day where the user is, `2026-12-31`
    pub today: String,
    /// Its prefix or id, if the text names none. Without both, the default board of the user.
    pub board: Option<String>,
    /// Words that are only text, although they look like something: their positions, from 0.
    pub plain: Vec<u32>,
}
impl Returns for QuickAdd { type Output = TicketInfo; type Error = Error; }

/// Changes up to 200 tickets at once, all or none: their values, or whether they are in the archive. What is left out stays as
/// it is. A new title is only for a single ticket. If a repeating ticket is done, the next one is created.
#[method("tacktick.ticket.change", public, spaces = "none")]
pub struct ChangeTickets { /** Names such as `TT-42`, or ids. 1 to 200. */ pub tickets: Vec<String>, pub title: Option<String>, pub values: Values, /** Into the archive, or out of it. */ pub archived: Option<bool> }
impl Returns for ChangeTickets { type Output = Vec<TicketInfo>; type Error = Error; }

/// Puts a ticket somewhere else in the order of its board, and into another status if one is given.
#[method("tacktick.ticket.place", public, spaces = "none")]
pub struct PlaceTicket { /** Its name such as `TT-42`, or its id. */ pub ticket: String, /** Its name or id. Without one, it stays. */ pub status: Option<String>, /** The ticket before it, on the same board. Without one, it comes first. */ pub behind: Option<String> }
impl Returns for PlaceTicket { type Output = TicketRow; type Error = Error; }

/// Moves a ticket with its sub-tickets to another board, where it gets a new number. Status, type and labels are matched by
/// name, fields too if they are of the same kind. What does not exist there is lost.
#[method("tacktick.ticket.to_board", public, spaces = "none")]
pub struct TicketToBoard { /** Its name such as `TT-42`, or its id. */ pub ticket: String, /** Its prefix or id. */ pub board: String }
impl Returns for TicketToBoard { type Output = TicketInfo; type Error = Error; }

/// Deletes tickets for good. Their sub-tickets stay as tickets of their own. To keep them, use `archived` of
/// `tacktick.ticket.change`.
#[method("tacktick.ticket.delete", public, spaces = "none")]
pub struct DeleteTickets { /** Names such as `TT-42`, or ids. 1 to 200. */ pub tickets: Vec<String> }
impl Returns for DeleteTickets { type Output = (); type Error = Error; }

/// Links two tickets, or removes such a link: the first one blocks, relates to or duplicates the other.
#[method("tacktick.ticket.link", public, spaces = "none")]
pub struct LinkTickets { pub ticket: String, /** blocks, blocked_by, relates, duplicates, duplicated_by */ pub kind: String, pub other: String, /** Takes the link away. */ pub remove: bool }
impl Returns for LinkTickets { type Output = (); type Error = Error; }

/// Decides whether the user is told about changes of a ticket.
#[method("tacktick.ticket.watch", public, spaces = "none")]
pub struct WatchTicket { /** Its name such as `TT-42`, or its id. */ pub ticket: String, pub on: bool }
impl Returns for WatchTicket { type Output = (); type Error = Error; }

/// Adds a line to the checklist of a ticket, or changes, ticks off or removes the one with this id. The caller chooses the id
/// of a new one.
#[method("tacktick.ticket.save_item", public, spaces = "none")]
pub struct SaveItem { pub item: ChecklistItemRow, /** Deletes it. */ pub remove: bool }
impl Returns for SaveItem { type Output = (); type Error = Error; }

/// Adds the address of a web page to a ticket, such as a pull request, or changes or removes the one with this id. The caller
/// chooses the id of a new one.
#[method("tacktick.ticket.save_url", public, spaces = "none")]
pub struct SaveUrl { pub url: TicketUrlRow, /** Deletes it. */ pub remove: bool }
impl Returns for SaveUrl { type Output = (); type Error = Error; }

/// Adds a file to a ticket, renames it or takes it away. After adding, send its content with `kernel.file.upload_link` and
/// `kernel.file.finish`.
#[method("tacktick.ticket.attach", public, spaces = "none")]
pub struct Attach { pub file: TicketFileRow, /** Deletes it. */ pub remove: bool }
impl Returns for Attach { type Output = (); type Error = Error; }

/// Writes a comment on a ticket, or changes one of the user. Markdown; `@` and a user id mentions somebody.
#[method("tacktick.ticket.comment", public, spaces = "none")]
pub struct Comment {
    /// Its name such as `TT-42`, or its id.
    pub ticket: String,
    /// To change one.
    pub id: Option<Id<CommentRow>>,
    pub text: String,
    /// For a new one. The same id again does nothing.
    #[serde(default)]
    pub new_id: Option<Id<CommentRow>>,
}
impl Returns for Comment { type Output = CommentRow; type Error = Error; }

/// Deletes a comment that the user wrote. Cannot be undone. Ids come from `tacktick.ticket.get`.
#[method("tacktick.ticket.delete_comment", public, spaces = "none")]
pub struct DeleteComment { /** Its name such as `TT-42`, or its id. */ pub ticket: String, pub id: Id<CommentRow> }
impl Returns for DeleteComment { type Output = (); type Error = Error; }

/// Comments and activity of a ticket, the newest first, page by page.
#[method("tacktick.ticket.history", public, spaces = "none", tool = "read")]
pub struct TicketHistory { /** Its name such as `TT-42`, or its id. */ pub ticket: String, /** `next` of the page before. */ pub after: Option<String>, /** 0: 100. At most 500. */ pub count: u32 }
impl Returns for TicketHistory { type Output = HistoryPage; type Error = Error; }
#[data]
pub struct HistoryPage { pub comments: Vec<CommentRow>, pub activity: Vec<ActivityRow>, pub next: Option<String> }

/// The habits in the selected spaces, of all members, with their check-ins, streaks and whether they are due today.
#[method("tacktick.habit.list", public, tool = "read")]
pub struct ListHabits { /** `2026-12-31` */ pub today: String, /** How many days back to give the check-ins, with today */ pub days: u32 }
impl Returns for ListHabits { type Output = Vec<HabitInfo>; type Error = Error; }
#[data]
pub struct HabitInfo { pub habit: HabitRow, pub days: Vec<DayCount>, pub due_today: bool, pub streak: u32, pub best_streak: u32, pub total: i64 }

#[data]
pub struct DayCount { pub day: String, pub count: u32 }

/// Creates a habit of the user, or replaces the one with this id. A new one needs exactly one selected space. The caller
/// chooses its id.
#[method("tacktick.habit.save", public)]
pub struct SaveHabit { pub habit: HabitRow }
impl Returns for SaveHabit { type Output = (); type Error = Error; }

/// Deletes a habit of the user with all its check-ins. Cannot be undone; `archived` in `tacktick.habit.save` can.
#[method("tacktick.habit.delete", public, spaces = "none")]
pub struct DeleteHabit { pub id: Id<HabitRow> }
impl Returns for DeleteHabit { type Output = (); type Error = Error; }

/// Checks in once more for a habit of the user on this day, and gives how often it was done that day.
#[method("tacktick.habit.check", public, spaces = "none")]
pub struct CheckHabit { pub id: Id<HabitRow>, /** `2026-12-31` */ pub day: String, /** Takes the last check-in of the day back instead. */ pub undo: bool }
impl Returns for CheckHabit { type Output = DayCount; type Error = Error; }

/// What the user was told: assigned tickets, mentions, comments, and what is due. The newest first.
#[method("tacktick.notice.list", public, spaces = "none", tool = "read")]
pub struct ListNotices { pub unseen_only: bool, /** `next` of the page before. */ pub after: Option<String>, /** 0: 100. At most 500. */ pub count: u32 }
impl Returns for ListNotices { type Output = NoticePage; type Error = Error; }
#[data]
pub struct NoticePage { pub notices: Vec<NoticeRow>, pub next: Option<String> }

/// Marks notices of the user as seen.
#[method("tacktick.notice.seen", public, spaces = "none")]
pub struct SeenNotices { /** Empty: all. */ pub ids: Vec<Id<NoticeRow>> }
impl Returns for SeenNotices { type Output = (); type Error = Error; }

#[event("tacktick.ticket_created")]
pub struct TicketCreated { pub ticket: Id<TicketRow>, pub board: Id<BoardRow> }
/// Names of the fields only, not what is in them.
#[event("tacktick.ticket_changed")]
pub struct TicketChanged { pub ticket: Id<TicketRow>, pub board: Id<BoardRow>, pub fields: Vec<String> }
/// Status of the kind done or cancelled.
#[event("tacktick.ticket_closed")]
pub struct TicketClosed { pub ticket: Id<TicketRow>, pub board: Id<BoardRow>, pub done: bool }
#[event("tacktick.comment_added")]
pub struct CommentAdded { pub ticket: Id<TicketRow>, pub comment: Id<CommentRow> }

/// Deletes the tickets of a board in steps.
#[job("tacktick.clear", minutes = 10)]
pub struct Clear { pub board: Id<BoardRow> }
