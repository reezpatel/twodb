//! The whole plugin, with people who are online, apps that were offline, and scripts.
mod background;
mod boards;
mod habits;
mod lists;
mod offline;
mod random;
mod speed;
mod tickets;

use std::time::Duration;
use tacktick::Tacktick;
use tacktick_api::*;
use twodb_sdk::{Error, Id, Result};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};

const DAY: i64 = 24 * 3_600_000;
const TODAY: &str = "2026-06-10";

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
#[track_caller]
fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> T {
        T { k: TestKernel::start(|k| k.plugin::<Tacktick>()).await }
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name).in_space("work")
    }
    fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    fn bob(&self) -> Caller<'_> {
        self.who("bob")
    }
    async fn phone(&self, name: &str) -> TestDevice<'_> {
        let mut d = self.k.device::<Contract>(name).await;
        d.sync().await;
        d
    }
    async fn board(&self, prefix: &str) -> BoardSetup {
        self.asha().call(CreateBoard { name: format!("Board {prefix}"), prefix: prefix.into(), mode: "task".into() }).await.unwrap()
    }
    async fn ticket(&self, board: &str, title: &str) -> TicketInfo {
        self.with(board, title, Values::default()).await
    }
    async fn with(&self, board: &str, title: &str, values: Values) -> TicketInfo {
        self.asha().call(CreateTicket { values, ..create(board, title) }).await.unwrap()
    }
    async fn get(&self, ticket: &str) -> TicketDetails {
        self.asha().call(GetTicket { ticket: ticket.into() }).await.unwrap()
    }
    /// `field:old>new` of each entry, the newest first.
    async fn activity(&self, ticket: &str) -> Vec<String> {
        let one = |c: &FieldChange| format!("{}:{}>{}", c.field, c.old.as_deref().unwrap_or(""), c.new.as_deref().unwrap_or(""));
        let show = |a: &ActivityRow| format!("{} {}{}", a.action, if a.automatic { "automatic " } else { "" }, a.changes.0.iter().map(one).collect::<Vec<_>>().join(" "));
        self.get(ticket).await.activity.iter().map(|a| show(a).trim().to_string()).collect()
    }
    /// `kind:text`, the newest first.
    async fn notices(&self, name: &str) -> Vec<String> {
        let mut all: Vec<_> = self.who(name).call(ListNotices { unseen_only: false, after: None, count: 0 }).await.unwrap().notices.into_iter().map(|n| format!("{}:{}", n.kind, n.text)).collect();
        all.sort();
        all
    }
    async fn sql(&self, sql: &str) {
        let text = sql.to_string();
        self.k.workspace().transaction(move |c| c.execute_batch(&text).map_err(Error::internal)).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail));
    }
    /// The first column of each row, as text.
    async fn rows(&self, sql: &str) -> Vec<String> {
        let text = sql.to_string();
        let read = move |c: &twodb_sdk::runtime::Connection| {
            let mut q = c.prepare(&text).map_err(Error::internal)?;
            let rows = q.query_map([], |r| r.get::<_, Option<String>>(0)).map_err(Error::internal)?;
            rows.map(|r| r.map(|r| r.unwrap_or("null".into())).map_err(Error::internal)).collect::<Result<Vec<_>>>()
        };
        self.k.workspace().transaction(read).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail))
    }
    async fn count(&self, from: &str) -> usize {
        self.rows(&format!("SELECT CAST(count(*) AS TEXT) FROM tacktick__{from}")).await[0].parse().unwrap()
    }
    /// Everything that has a time becomes older.
    async fn pass(&self, ms: i64) {
        let all = [("activity", "at"), ("notice", "at"), ("ticket", "created_at"), ("ticket", "edited_at"), ("ticket", "closed_at"), ("comment", "created_at"), ("ticket_file", "added_at")];
        self.sql(&all.map(|(t, c)| format!("UPDATE tacktick__{t} SET {c} = {c} - {ms} WHERE {c} > 0")).join(";")).await;
    }
    /// Does all work that is due. None may fail.
    async fn work(&self) -> Vec<String> {
        let done = self.k.run_jobs().await;
        for (name, e) in &done {
            assert_eq!(*e, None, "{name}");
        }
        done.into_iter().map(|d| d.0).collect()
    }
    async fn night(&self) {
        // A schedule counts from the time it was first seen.
        self.work().await;
        assert!(self.later(Duration::from_secs(86_400)).await.contains(&"tidy".to_string()));
    }
    async fn later(&self, time: Duration) -> Vec<String> {
        self.k.wait(time);
        self.work().await
    }
}

fn create(board: &str, title: &str) -> CreateTicket {
    CreateTicket { id: None, board: board.into(), title: title.into(), values: Values::default(), items: vec![] }
}
fn change(ticket: &str, values: Values) -> ChangeTickets {
    ChangeTickets { tickets: vec![ticket.into()], title: None, values, archived: None }
}
fn status(name: &str) -> Values {
    Values { status: Some(name.into()), ..Default::default() }
}
fn quick(text: &str) -> QuickAdd {
    QuickAdd { id: None, text: text.into(), today: TODAY.into(), board: None, plain: vec![] }
}
fn place(ticket: &str, behind: Option<&str>) -> PlaceTicket {
    PlaceTicket { ticket: ticket.into(), status: None, behind: behind.map(Into::into) }
}
fn list(board: Option<&str>) -> ListTickets {
    ListTickets { board: board.map(Into::into), filter: Filter::default(), sort: String::new(), after: None, count: 0 }
}
fn say(ticket: &str, text: &str) -> Comment {
    Comment { ticket: ticket.into(), id: None, text: text.into(), new_id: None }
}
fn titles(p: &TicketPage) -> Vec<&str> {
    p.tickets.iter().map(|t| &*t.ticket.title).collect()
}
/// One made by an app.
fn ticket(b: &BoardSetup, by: &str, title: &str) -> TicketRow {
    TicketRow {
        id: Id::new(), board_id: b.board.id, number: None, title: title.into(), description: String::new(), status_id: b.statuses[1].id, type_id: None, parent_id: None, assignee_id: None,
        priority: None, points: None, minutes: None, size: None, starts_on: None, due_on: None, due_time: None, repeats: None, repeats_from: "due".into(), place: "a0".into(), archived: false,
        closed_at: None, created_by: user(by), created_at: now(), edited_at: now(),
    }
}
fn board_row(by: &str, prefix: &str) -> BoardRow {
    BoardRow {
        id: Id::new(), mode: "todo".into(), prefix: prefix.into(), name: prefix.into(), description: String::new(), color: "#4f63ad".into(), points: false, times: false, sizes: false,
        place: "a0".into(), archived: false, created_by: user(by), created_at: now(),
    }
}
fn preference(name: &str) -> PreferenceRow {
    PreferenceRow {
        id: Id::derived("tacktick.preference", &user(name).to_string()), owner_id: user(name), default_board: None, time_zone: "UTC".into(), week_starts: "monday".into(), morning: None,
        notify_assigned: true, notify_comments: true,
    }
}
fn codes(r: &twodb_sdk_test::Report) -> Vec<String> {
    let mut all: Vec<_> = r.refused.iter().map(|r| format!("{} {}", r.table.trim_start_matches("tacktick__"), r.code)).collect();
    all.sort();
    all
}
