//! What programs can ask, and what is told to other plugins.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

/// Everything the menus need, in one call.
#[method("tacktick.start", public)]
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

#[method("tacktick.preference.save", public, spaces = "none")]
pub struct SavePreference { pub preference: PreferenceRow }
impl Returns for SavePreference { type Output = (); type Error = Error; }

/// Comes with statuses, and a task board also with types.
#[method("tacktick.board.create", public, spaces = "single")]
pub struct CreateBoard { pub name: String, /** 2 to 5 letters or digits */ pub prefix: String, /** task, todo */ pub mode: String }
impl Returns for CreateBoard { type Output = BoardSetup; type Error = Error; }

/// Name, description, color, estimates, order, archive.
#[method("tacktick.board.save", public, spaces = "none")]
pub struct SaveBoard { pub board: BoardRow }
impl Returns for SaveBoard { type Output = (); type Error = Error; }

/// To another space, with all its tickets.
#[method("tacktick.board.move", public, spaces = "none")]
pub struct MoveBoard { pub id: Id<BoardRow>, pub space: SpaceId }
impl Returns for MoveBoard { type Output = (); type Error = Error; }

/// With all its tickets. Cannot be undone, archiving can.
#[method("tacktick.board.delete", public, interactive_only, spaces = "none")]
pub struct DeleteBoard { pub id: Id<BoardRow> }
impl Returns for DeleteBoard { type Output = (); type Error = Error; }

/// Creates or changes one.
#[method("tacktick.board.save_part", public, spaces = "none")]
pub struct SavePart { pub part: Part }
impl Returns for SavePart { type Output = (); type Error = Error; }
#[data]
pub enum Part { Status { row: StatusRow }, Label { row: LabelRow }, Type { row: TicketTypeRow }, Field { row: FieldRow }, Option { row: FieldOptionRow } }

/// A status can only go if its tickets get another one.
#[method("tacktick.board.delete_part", public, spaces = "none")]
pub struct DeletePart { pub board: Id<BoardRow>, /** status, label, type, field, option */ pub kind: String, pub id: String, pub instead: Option<String> }
impl Returns for DeletePart { type Output = (); type Error = Error; }

/// Tickets are named by `TT-42` or by id; boards by prefix or id; status, type, labels and fields by name or id; people by
/// name, id or `me`. If a name fits several, the error lists them.
#[method("tacktick.ticket.list", public)]
pub struct ListTickets {
    /// Without one, all boards of the selected spaces.
    pub board: Option<String>,
    pub filter: Filter,
    /// place, due, priority, size, created, edited
    pub sort: String,
    pub after: Option<String>,
    pub count: u32,
}
impl Returns for ListTickets { type Output = TicketPage; type Error = Error; }
/// Several values in one field: any of them. Several fields: all of them.
#[data]
#[derive(Default)]
pub struct Filter {
    pub text: Option<String>,
    pub status: Vec<String>,
    /// backlog, todo, doing, done, cancelled
    pub kinds: Vec<String>,
    pub assignee: Vec<String>,
    pub priority: Vec<String>,
    pub sizes: Vec<String>,
    pub types: Vec<String>,
    pub labels: Vec<String>,
    pub parent: Option<String>,
    pub due_first: Option<String>,
    pub due_last: Option<String>,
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

/// today (with overdue), tomorrow, week, month, open, mine, closed: over all boards of the selected spaces.
#[method("tacktick.ticket.smart", public)]
pub struct SmartList { pub list: String, /** The day where the user is, `2026-12-31` */ pub today: String, pub after: Option<String>, pub count: u32 }
impl Returns for SmartList { type Output = TicketPage; type Error = Error; }

/// All that touch these days, for calendar and timeline.
#[method("tacktick.ticket.between", public)]
pub struct TicketsBetween { pub board: Option<String>, pub first: String, pub last: String }
impl Returns for TicketsBetween { type Output = Vec<TicketInfo>; type Error = Error; }

#[method("tacktick.ticket.get", public, spaces = "none")]
pub struct GetTicket { pub ticket: String }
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

/// Only board and title are needed.
#[method("tacktick.ticket.create", public, spaces = "none")]
pub struct CreateTicket {
    /// The caller may choose it. The same one again creates nothing, so trying again is safe.
    pub id: Option<Id<TicketRow>>,
    pub board: String,
    pub title: String,
    pub values: Values,
    pub items: Vec<String>,
}
impl Returns for CreateTicket { type Output = TicketInfo; type Error = Error; }
/// Empty fields stay as they are. `clear` empties fields, by their name here.
#[data]
#[derive(Default)]
pub struct Values {
    pub description: Option<String>,
    pub status: Option<String>,
    pub ticket_type: Option<String>,
    pub parent: Option<String>,
    pub assignee: Option<String>,
    pub priority: Option<String>,
    pub points: Option<f64>,
    pub minutes: Option<i64>,
    /// xs, s, m, l, xl, xxl
    pub size: Option<String>,
    pub starts_on: Option<String>,
    pub due_on: Option<String>,
    pub due_time: Option<String>,
    pub repeats: Option<String>,
    pub repeats_from: Option<String>,
    pub add_labels: Vec<String>,
    pub remove_labels: Vec<String>,
    pub fields: Vec<NamedValue>,
    pub clear: Vec<String>,
}
#[data]
pub struct NamedValue { pub field: String, pub value: FieldValue }

/// One line, such as `pay rent tomorrow 5pm !high #home every month`. A label that does not exist is created.
#[method("tacktick.ticket.quick", public, spaces = "none")]
pub struct QuickAdd {
    /// As in `CreateTicket`.
    pub id: Option<Id<TicketRow>>,
    pub text: String,
    /// The day where the user is, `2026-12-31`
    pub today: String,
    /// If the text names none. Otherwise the default board of the user.
    pub board: Option<String>,
    /// Words that are only text, although they look like something: their positions, from 0.
    pub plain: Vec<u32>,
}
impl Returns for QuickAdd { type Output = TicketInfo; type Error = Error; }

/// Up to 200 at once. All or none.
#[method("tacktick.ticket.change", public, spaces = "none")]
pub struct ChangeTickets { pub tickets: Vec<String>, pub title: Option<String>, pub values: Values, pub archived: Option<bool> }
impl Returns for ChangeTickets { type Output = Vec<TicketInfo>; type Error = Error; }

/// Dragging: into a status, behind another ticket, or to the start.
#[method("tacktick.ticket.place", public, spaces = "none")]
pub struct PlaceTicket { pub ticket: String, pub status: Option<String>, pub behind: Option<String> }
impl Returns for PlaceTicket { type Output = TicketRow; type Error = Error; }

/// Gets a new number there. Status, type and labels are matched by name, fields too if they are of the same kind.
#[method("tacktick.ticket.to_board", public, spaces = "none")]
pub struct TicketToBoard { pub ticket: String, pub board: String }
impl Returns for TicketToBoard { type Output = TicketInfo; type Error = Error; }

#[method("tacktick.ticket.delete", public, spaces = "none")]
pub struct DeleteTickets { pub tickets: Vec<String> }
impl Returns for DeleteTickets { type Output = (); type Error = Error; }

/// kind: blocks, relates, duplicates
#[method("tacktick.ticket.link", public, spaces = "none")]
pub struct LinkTickets { pub ticket: String, pub kind: String, pub other: String, pub remove: bool }
impl Returns for LinkTickets { type Output = (); type Error = Error; }

#[method("tacktick.ticket.watch", public, spaces = "none")]
pub struct WatchTicket { pub ticket: String, pub on: bool }
impl Returns for WatchTicket { type Output = (); type Error = Error; }

#[method("tacktick.ticket.save_item", public, spaces = "none")]
pub struct SaveItem { pub item: ChecklistItemRow, pub remove: bool }
impl Returns for SaveItem { type Output = (); type Error = Error; }

#[method("tacktick.ticket.save_url", public, spaces = "none")]
pub struct SaveUrl { pub url: TicketUrlRow, pub remove: bool }
impl Returns for SaveUrl { type Output = (); type Error = Error; }

/// Then send the file with `kernel.file.upload_link` and `kernel.file.finish`.
#[method("tacktick.ticket.attach", public, spaces = "none")]
pub struct Attach { pub file: TicketFileRow, pub remove: bool }
impl Returns for Attach { type Output = (); type Error = Error; }

#[method("tacktick.ticket.comment", public, spaces = "none")]
pub struct Comment {
    pub ticket: String,
    /// To change one.
    pub id: Option<Id<CommentRow>>,
    pub text: String,
    /// For a new one. The same id again does nothing.
    #[serde(default)]
    pub new_id: Option<Id<CommentRow>>,
}
impl Returns for Comment { type Output = CommentRow; type Error = Error; }

#[method("tacktick.ticket.delete_comment", public, spaces = "none")]
pub struct DeleteComment { pub ticket: String, pub id: Id<CommentRow> }
impl Returns for DeleteComment { type Output = (); type Error = Error; }

/// Older comments and activity.
#[method("tacktick.ticket.history", public, spaces = "none")]
pub struct TicketHistory { pub ticket: String, pub after: Option<String>, pub count: u32 }
impl Returns for TicketHistory { type Output = HistoryPage; type Error = Error; }
#[data]
pub struct HistoryPage { pub comments: Vec<CommentRow>, pub activity: Vec<ActivityRow>, pub next: Option<String> }

#[method("tacktick.habit.list", public)]
pub struct ListHabits { /** `2026-12-31` */ pub today: String, /** How far back to give the days */ pub days: u32 }
impl Returns for ListHabits { type Output = Vec<HabitInfo>; type Error = Error; }
#[data]
pub struct HabitInfo { pub habit: HabitRow, pub days: Vec<DayCount>, pub due_today: bool, pub streak: u32, pub best_streak: u32, pub total: i64 }

#[data]
pub struct DayCount { pub day: String, pub count: u32 }

#[method("tacktick.habit.save", public)]
pub struct SaveHabit { pub habit: HabitRow }
impl Returns for SaveHabit { type Output = (); type Error = Error; }

#[method("tacktick.habit.delete", public, spaces = "none")]
pub struct DeleteHabit { pub id: Id<HabitRow> }
impl Returns for DeleteHabit { type Output = (); type Error = Error; }

/// `undo` takes the last one of the day back.
#[method("tacktick.habit.check", public, spaces = "none")]
pub struct CheckHabit { pub id: Id<HabitRow>, pub day: String, pub undo: bool }
impl Returns for CheckHabit { type Output = DayCount; type Error = Error; }

#[method("tacktick.notice.list", public, spaces = "none")]
pub struct ListNotices { pub unseen_only: bool, pub after: Option<String>, pub count: u32 }
impl Returns for ListNotices { type Output = NoticePage; type Error = Error; }
#[data]
pub struct NoticePage { pub notices: Vec<NoticeRow>, pub next: Option<String> }

/// Without ids, all.
#[method("tacktick.notice.seen", public, spaces = "none")]
pub struct SeenNotices { pub ids: Vec<Id<NoticeRow>> }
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
