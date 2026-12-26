use super::*;
use tacktick_api as api;
use twodb_contract::data;

/// A new ticket.
#[data]
struct NewTicket {
    board: String,
    title: String,
    /// Markdown.
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    assignee: Option<String>,
    #[serde(default)]
    priority: Option<String>,
    /// Such as 2026-12-31.
    #[serde(default)]
    due_on: Option<String>,
    #[serde(default)]
    labels: Vec<String>,
    /// Makes it a sub-ticket of this one, such as TT-42.
    #[serde(default)]
    parent: Option<String>,
    /// Lines of the checklist.
    #[serde(default)]
    items: Vec<String>,
}
#[data]
struct ChangedTicket {
    /// Such as TT-42.
    ticket: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    assignee: Option<String>,
    #[serde(default)]
    priority: Option<String>,
    /// Such as 2026-12-31.
    #[serde(default)]
    due_on: Option<String>,
    #[serde(default)]
    add_labels: Vec<String>,
    #[serde(default)]
    remove_labels: Vec<String>,
}
#[data]
struct FindTickets {
    #[serde(default)]
    board: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    status: Vec<String>,
    #[serde(default)]
    assignee: Vec<String>,
    #[serde(default)]
    labels: Vec<String>,
    /// Due on this day or before, such as 2026-12-31.
    #[serde(default)]
    due_until: Option<String>,
    /// 50 unless given, at most 100.
    #[serde(default)]
    count: Option<u32>,
}
#[data]
struct OneTicket {
    /// Such as TT-42.
    ticket: String,
}
#[data]
struct NewComment {
    /// Such as TT-42.
    ticket: String,
    /// Markdown.
    text: String,
}
#[data]
struct Commented {
    comment: api::CommentRow,
    ticket: api::TicketInfo,
}

async fn boards(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    let all = cx.call(api::Start {}).await?.boards;
    Ok(all.into_iter().filter(|b| !b.board.archived).map(|b| choice(b.board.id, b.board.name)).collect())
}
/// Of the chosen board, or of all if none is chosen yet.
async fn of_board(cx: Cx, v: Value, names: impl Fn(api::BoardSetup) -> Vec<String>) -> Result<Vec<Choice>> {
    let board = v["board"].as_str().unwrap_or_default().to_string();
    let mut all = cx.call(api::Start {}).await?.boards;
    if all.iter().any(|b| b.board.id.to_string() == board) {
        all.retain(|b| b.board.id.to_string() == board);
    }
    let names: std::collections::BTreeSet<String> = all.into_iter().flatten_names(names);
    Ok(names.into_iter().map(|n| choice(&n, &n)).collect())
}
trait Names {
    fn flatten_names(self, f: impl Fn(api::BoardSetup) -> Vec<String>) -> std::collections::BTreeSet<String>;
}
impl<I: Iterator<Item = api::BoardSetup>> Names for I {
    fn flatten_names(self, f: impl Fn(api::BoardSetup) -> Vec<String>) -> std::collections::BTreeSet<String> {
        self.flat_map(f).collect()
    }
}
async fn statuses(cx: Cx, v: Value) -> Result<Vec<Choice>> {
    of_board(cx, v, |b| b.statuses.into_iter().map(|s| s.name).collect()).await
}
async fn labels(cx: Cx, v: Value) -> Result<Vec<Choice>> {
    of_board(cx, v, |b| b.labels.into_iter().map(|l| l.name).collect()).await
}
const PRIORITIES: &[&str] = &["urgent", "high", "medium", "low"];

pub fn actions() -> Vec<Action> {
    vec![
        action("tacktick.ticket.create", "Create a ticket", "A new ticket on a board", async |cx: Cx, i: NewTicket, seed| {
            let values = api::Values { description: i.description, status: i.status, assignee: i.assignee, priority: i.priority, due_on: i.due_on, add_labels: i.labels, parent: i.parent, ..Default::default() };
            Ok(cx.call(api::CreateTicket { id: Some(Id::derived("kinetic.ticket", &seed)), board: i.board, title: i.title, values, items: i.items }).await?)
        })
        .safe()
        .choices("board", boards)
        .choices("status", statuses)
        .choices("labels", labels)
        .choices("assignee", people)
        .choices("priority", fixed(PRIORITIES)),
        action("tacktick.ticket.change", "Change a ticket", "Changes only the fields that have a value", async |cx: Cx, i: ChangedTicket, _| {
            let values = api::Values { description: i.description, status: i.status, assignee: i.assignee, priority: i.priority, due_on: i.due_on, add_labels: i.add_labels, remove_labels: i.remove_labels, ..Default::default() };
            let mut all = cx.call(api::ChangeTickets { tickets: vec![i.ticket], title: i.title, values, archived: None }).await?;
            all.pop().ok_or_else(|| error("not_found", "There is no such ticket."))
        })
        .safe()
        .choices("status", statuses)
        .choices("add_labels", labels)
        .choices("remove_labels", labels)
        .choices("assignee", people)
        .choices("priority", fixed(PRIORITIES)),
        action("tacktick.ticket.list", "Find tickets", "Tickets that fit all conditions, in the space of the workflow", async |cx: Cx, i: FindTickets, _| {
            let filter = api::Filter { text: i.text, status: i.status, assignee: i.assignee, labels: i.labels, due_last: i.due_until, ..Default::default() };
            Ok(cx.call(api::ListTickets { board: i.board, filter, sort: String::new(), after: None, count: i.count.unwrap_or(50) }).await?)
        })
        .reads_only()
        .choices("board", boards)
        .choices("status", statuses)
        .choices("labels", labels)
        .choices("assignee", people),
        action("tacktick.ticket.get", "Get a ticket", "With its comments, checklist and links", async |cx: Cx, i: OneTicket, _| Ok(cx.call(api::GetTicket { ticket: i.ticket }).await?)).reads_only(),
        action("tacktick.ticket.comment", "Comment on a ticket", "Writes a comment", async |cx: Cx, i: NewComment, seed| {
            Ok(cx.call(api::Comment { ticket: i.ticket, id: None, text: i.text, new_id: Some(Id::derived("kinetic.comment", &seed)) }).await?)
        })
        .safe(),
    ]
}

async fn ticket(cx: &Cx, id: Id<api::TicketRow>) -> Result<(api::TicketInfo, Option<Vec<SpaceId>>)> {
    let info = cx.call(api::GetTicket { ticket: id.to_string() }).await?.info;
    let spaces = cx.row_spaces::<api::BoardRow>(&info.ticket.board_id).await?;
    Ok((info, Some(spaces)))
}
pub fn events() -> Vec<Happening> {
    vec![
        event("Ticket created", "On any board of the space", async |cx: Cx, e: api::TicketCreated| ticket(&cx, e.ticket).await),
        event("Ticket changed", "Its title, status, assignee or another field", async |cx: Cx, e: api::TicketChanged| ticket(&cx, e.ticket).await),
        event("Ticket closed", "Done or cancelled", async |cx: Cx, e: api::TicketClosed| ticket(&cx, e.ticket).await),
        event("Comment added", "On any ticket of the space", async |cx: Cx, e: api::CommentAdded| {
            let all = cx.call(api::GetTicket { ticket: e.ticket.to_string() }).await?;
            let comment = all.comments.into_iter().find(|c| c.id == e.comment).ok_or_else(crate::missing)?;
            let (ticket, spaces) = ticket(&cx, e.ticket).await?;
            Ok((Commented { comment, ticket }, spaces))
        }),
    ]
}
