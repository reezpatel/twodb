#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!(
    "tacktick",
    methods = [Start, SavePreference, CreateBoard, SaveBoard, MoveBoard, DeleteBoard, SavePart, DeletePart, ListTickets, SmartList, TicketsBetween, GetTicket, CreateTicket, QuickAdd, ChangeTickets, PlaceTicket, TicketToBoard, DeleteTickets, LinkTickets, WatchTicket, SaveItem, SaveUrl, Attach, Comment, DeleteComment, TicketHistory, ListHabits, SaveHabit, DeleteHabit, CheckHabit, ListNotices, SeenNotices],
    jobs = [Clear],
    events = [TicketCreated, TicketChanged, TicketClosed, CommentAdded],
    tables = [BoardRow, StatusRow, LabelRow, TicketTypeRow, FieldRow, FieldOptionRow, TicketRow, TicketLabelRow, TicketFieldRow, TicketLinkRow, ChecklistItemRow, TicketFileRow, TicketUrlRow, TicketWatcherRow, CommentRow, ActivityRow, HabitRow, HabitCheckRow, NoticeRow, PreferenceRow]
);
