//! What apps keep offline.
use crate::Contract;
use twodb_contract::prelude::*;

/// In exactly one space. A todo board uses the same tables and hides most of it.
#[table(sync, spaces, visible = "workspace")]
pub struct BoardRow {
    pub id: Id<BoardRow>,
    /// task, todo. Never changes.
    pub mode: String,
    /// `TT` in `TT-42`. Never changes. If two boards got the same one offline, the server adds a digit to the second.
    #[index]
    pub prefix: String,
    pub name: String,
    pub description: String,
    pub color: String,
    /// Which estimates the board shows. Any of them, also several.
    pub points: bool,
    pub times: bool,
    pub sizes: bool,
    pub place: String,
    pub archived: bool,
    pub created_by: UserId,
    pub created_at: i64,
}

/// A column of the board.
#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct StatusRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<StatusRow>,
    pub name: String,
    pub color: String,
    /// backlog, todo, doing, done, cancelled. What it means on every board.
    pub kind: String,
    pub place: String,
}

#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct LabelRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<LabelRow>,
    pub name: String,
    pub color: String,
}

/// Such as Bug or Feature.
#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct TicketTypeRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<TicketTypeRow>,
    pub name: String,
    pub icon: String,
    pub color: String,
    pub place: String,
}

/// A field the board adds to its tickets.
#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct FieldRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<FieldRow>,
    pub name: String,
    /// text, number, day, choice, checkbox, link. Never changes.
    pub kind: String,
    pub place: String,
}

/// For fields of the kind `choice`.
#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct FieldOptionRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<FieldOptionRow>,
    pub field_id: Id<FieldRow>,
    pub name: String,
    pub color: String,
    pub place: String,
}

#[table(sync, visible = "workspace", index = "board_id, number", index = "board_id, place", index = "board_id, archived, closed_at, due_on")]
pub struct TicketRow {
    pub id: Id<TicketRow>,
    /// Changed only by `tacktick.ticket.to_board`.
    pub board_id: Id<BoardRow>,
    /// 42 in `TT-42`. Server: a ticket made offline has none until it is synced.
    pub number: Option<i64>,
    pub title: String,
    /// Markdown.
    pub description: String,
    #[index]
    pub status_id: Id<StatusRow>,
    pub type_id: Option<Id<TicketTypeRow>>,
    /// Makes it a sub-ticket. Only one level.
    #[index]
    pub parent_id: Option<Id<TicketRow>>,
    #[index]
    pub assignee_id: Option<UserId>,
    /// urgent, high, medium, low
    pub priority: Option<String>,
    pub points: Option<f64>,
    pub minutes: Option<i64>,
    /// xs, s, m, l, xl, xxl
    pub size: Option<String>,
    /// Days are text such as `2026-12-31`, times such as `17:30`.
    pub starts_on: Option<String>,
    #[index]
    pub due_on: Option<String>,
    pub due_time: Option<String>,
    /// RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO`
    pub repeats: Option<String>,
    /// Counted from: due, done
    pub repeats_from: String,
    /// Text that sorts between its neighbours, so moving a ticket changes one row.
    pub place: String,
    pub archived: bool,
    /// Server: when it got a status of the kind done or cancelled.
    pub closed_at: Option<i64>,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_at: i64,
}

#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketLabelRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    #[index]
    pub label_id: Id<LabelRow>,
}

#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketFieldRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    #[index]
    pub field_id: Id<FieldRow>,
    pub value: Json<Option<FieldValue>>,
}

/// This ticket blocks, relates to or duplicates the other one.
#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketLinkRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    #[index]
    pub other_id: Id<TicketRow>,
    /// blocks, relates, duplicates
    #[id]
    pub kind: String,
}

#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct ChecklistItemRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    pub id: Id<ChecklistItemRow>,
    pub text: String,
    pub done: bool,
    pub place: String,
}

#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketFileRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    pub id: Id<TicketFileRow>,
    pub name: String,
    pub kind: String,
    pub size: i64,
    pub file: Option<FileId>,
    pub added_by: UserId,
    pub added_at: i64,
}

/// An address on the web, such as a pull request.
#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketUrlRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    pub id: Id<TicketUrlRow>,
    pub url: String,
    pub title: String,
}

/// Who is told about changes.
#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct TicketWatcherRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    pub user_id: UserId,
}

#[table(sync, visible = "parent(TicketRow, ticket_id)")]
pub struct CommentRow {
    #[id]
    pub ticket_id: Id<TicketRow>,
    #[id]
    pub id: Id<CommentRow>,
    pub author_id: UserId,
    /// Server: it came from an API key or an agent, not from the person.
    pub automatic: bool,
    /// Markdown. `@` and a user id mentions somebody.
    pub text: String,
    pub created_at: i64,
    pub edited_at: Option<i64>,
}

/// What happened to a ticket. Only the server writes it. Apps keep the last 90 days.
#[table(sync, visible = "workspace", window = "at, 90 days", index = "ticket_id, at")]
pub struct ActivityRow {
    pub id: Id<ActivityRow>,
    pub ticket_id: Id<TicketRow>,
    pub user_id: Option<UserId>,
    pub automatic: bool,
    /// created, changed, commented, moved, deleted
    pub action: String,
    pub changes: Json<Vec<FieldChange>>,
    pub at: i64,
}

/// Everybody sees it, only the owner changes it.
#[table(sync, spaces, visible = "workspace", owner = "owner_id")]
pub struct HabitRow {
    pub id: Id<HabitRow>,
    pub owner_id: UserId,
    pub name: String,
    pub color: String,
    pub schedule: Json<Schedule>,
    /// How often on one day.
    pub target: i64,
    pub goal_streak: Option<i64>,
    /// `07:30`
    pub remind_at: Option<String>,
    pub starts_on: String,
    pub archived: bool,
    pub place: String,
}

/// One check-in. Taking it back deletes it. A row each, so two offline devices both count.
#[table(sync, visible = "parent(HabitRow, habit_id)")]
pub struct HabitCheckRow {
    #[id]
    pub habit_id: Id<HabitRow>,
    #[id]
    pub id: Id<HabitCheckRow>,
    /// `2026-12-31`
    pub day: String,
    pub at: i64,
}

/// Something the user should know. The server writes it, the user marks it as seen.
#[table(sync, visible = "owner", owner = "owner_id", window = "at, 90 days")]
pub struct NoticeRow {
    /// `Id::derived`, so nothing is told twice.
    pub id: Id<NoticeRow>,
    pub owner_id: UserId,
    /// assigned, mentioned, commented, closed, due, habit
    pub kind: String,
    #[index]
    pub ticket_id: Option<Id<TicketRow>>,
    pub habit_id: Option<Id<HabitRow>>,
    pub by_user: Option<UserId>,
    pub text: String,
    pub at: i64,
    pub seen: bool,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct PreferenceRow {
    /// `Id::derived` from the user.
    pub id: Id<PreferenceRow>,
    pub owner_id: UserId,
    /// Where quick-add puts tickets if the text names no board.
    pub default_board: Option<Id<BoardRow>>,
    pub time_zone: String,
    /// monday, sunday
    pub week_starts: String,
    /// When to tell what is due today, `08:00`. Without one, not at all.
    pub morning: Option<String>,
    pub notify_assigned: bool,
    pub notify_comments: bool,
}

#[data]
pub enum FieldValue { Text { text: String }, Number { number: f64 }, Day { day: String }, Choice { option: Id<FieldOptionRow> }, Checkbox { on: bool }, Link { url: String } }

#[data]
#[derive(Default)]
pub enum Schedule {
    #[default]
    Daily,
    /// 1 is Monday.
    Weekdays { days: Vec<u32> },
    /// Any days, but so many in a week.
    TimesAWeek { times: u32 },
    Every { days: u32 },
    Monthly { day: u32 },
}

#[data]
pub struct FieldChange { pub field: String, pub old: Option<String>, pub new: Option<String> }
