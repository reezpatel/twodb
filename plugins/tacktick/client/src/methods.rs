//! Which methods are answered here, and how.
use crate::{Tacktick, store::{Copy, Edit, SEND_FIRST}};
use serde_json::{Map, Value as Json};
use tacktick_api::*;
use tacktick_core::{boards, find, habits, lists, notices, now, tickets};
use twodb_contract::{Method, Request, Spaces, prelude::*};

/// Another edit may come in while the first is sent.
const TRIES: usize = 3;
/// The server sends 90 days of activity. One less, as clocks differ.
const ACTIVITY: i64 = 89 * 24 * 60 * 60_000;

/// As on the server: a request without fields may be `{}`, `null` or nothing.
fn read<M: Request>(v: Json) -> Result<M> {
    let v = if v.is_null() { Json::Object(Map::new()) } else { v };
    serde_json::from_value(v).map_err(|e| Error::new("invalid_params", e.to_string()))
}
/// The spaces this method looks at.
fn scope<M: Request>(spaces: &[SpaceId]) -> Result<Vec<SpaceId>> {
    match M::SPACES {
        Some(Spaces::None) => Ok(vec![]),
        Some(Spaces::Single) if spaces.len() > 1 => Err(Error::new("scope.single_space_only", "Select only one space.")),
        _ => Ok(spaces.to_vec()),
    }
}
/// The disk may be slow, and others wait.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}

impl Tacktick {
    async fn read<M: Method, T: Send + 'static>(&self, spaces: &[SpaceId], r: M, f: impl FnOnce(&Copy, M) -> Result<T> + Send + 'static) -> Result<T> {
        let (w, spaces) = (self.w.clone(), scope::<M>(spaces)?);
        blocking(move || w.read(|rows| f(&Copy(&rows.in_spaces(&spaces)), r))).await
    }
    /// If the server has to know older edits first, they are sent, which needs the network.
    async fn change<M: Method + Clone>(&self, spaces: &[SpaceId], r: M, f: fn(&Edit, M) -> Result<M::Output>) -> Result<M::Output> {
        let spaces = scope::<M>(spaces)?;
        for n in 1.. {
            let (w, spaces, r) = (self.w.clone(), spaces.clone(), r.clone());
            let done = blocking(move || {
                w.edit(|tx| {
                    let tx = tx.in_spaces(&spaces);
                    let edit = Edit::new(&tx)?;
                    let done = f(&edit, r)?;
                    edit.finish().map(|_| done)
                })
            })
            .await;
            match done {
                Err(e) if e.code == SEND_FIRST && n < TRIES => self.w.sync_now().await?,
                done => return done,
            }
        }
        unreachable!("the last try returns")
    }
    /// Only the server can do it. It has to know everything first, and what it did comes back at once.
    async fn on_server<M: Method>(&self, spaces: &[SpaceId], r: M) -> Result<M::Output> {
        scope::<M>(spaces)?;
        self.w.sync_now().await?;
        let done = self.w.call_in(r, spaces).await?;
        // It is done, whether that can be seen here at once or not.
        let _ = self.w.sync_now().await;
        Ok(done)
    }
}

macro_rules! methods {
    ($($(#[$doc:meta])* $how:ident $name:ident: $request:ident => $f:path;)*) => {
        impl Tacktick {
            $($(#[$doc])*
            pub async fn $name(&self, r: $request) -> Result<<$request as Returns>::Output> {
                self.$how(&self.w.selected_spaces(), r, |s, r| $f(s, r)).await
            })*

            /// The same in these spaces instead of the selected ones.
            pub async fn call_json_in(&self, method: &str, params: Json, spaces: &[SpaceId]) -> Result<Json> {
                match method {
                    $(<$request as Request>::NAME => {
                        let done = self.$how(spaces, read::<$request>(params)?, |s, r| $f(s, r)).await?;
                        serde_json::to_value(done).map_err(Error::internal)
                    })*
                    <TicketToBoard as Request>::NAME => {
                        serde_json::to_value(self.on_server(spaces, read::<TicketToBoard>(params)?).await?).map_err(Error::internal)
                    }
                    "kernel.members" => {
                        let w = self.w.clone();
                        blocking(move || w.read(|r| serde_json::to_value(r.members()?).map_err(Error::internal))).await
                    }
                    _ => self.w.call_json_in(method, params, spaces).await,
                }
            }
        }
    };
}
methods! {
    read start: Start => boards::start;
    change save_preference: SavePreference => notices::save_preference;
    change create_board: CreateBoard => boards::create_board;
    /// Archiving needs the network if something on the board was not sent yet.
    change save_board: SaveBoard => boards::save_board;
    change move_board: MoveBoard => boards::move_board;
    /// Needs the network if something on the board was not sent yet.
    change delete_board: DeleteBoard => boards::delete_board;
    change save_part: SavePart => boards::save_part;
    /// Needs the network with `instead`, and if an edit that was not sent yet is about it.
    delete_or_replace delete_part: DeletePart => boards::delete_part;
    read list_tickets: ListTickets => lists::list;
    read smart_list: SmartList => lists::smart;
    read tickets_between: TicketsBetween => lists::between;
    /// If it is not here, the server is asked: it knows older names. The activity is that of the last 90 days.
    get_or_ask get_ticket: GetTicket => tickets::get;
    change create_ticket: CreateTicket => tickets::create;
    change quick_add: QuickAdd => tickets::quick_add;
    change change_tickets: ChangeTickets => tickets::change_tickets;
    change place_ticket: PlaceTicket => tickets::place_ticket;
    change delete_tickets: DeleteTickets => tickets::delete;
    change link_tickets: LinkTickets => tickets::link;
    change watch_ticket: WatchTicket => tickets::watch;
    change save_item: SaveItem => tickets::save_item;
    change save_url: SaveUrl => tickets::save_url;
    /// Changing the name and removing work here. A new one needs the network, as the caller then sends the file to the server;
    /// `add_file` does all of it here.
    attach_or_ask attach: Attach => tickets::attach;
    change comment: Comment => tickets::comment;
    change delete_comment: DeleteComment => tickets::delete_comment;
    /// Activity of more than 90 days ago comes from the server. Without a network it is left out.
    history_or_ask ticket_history: TicketHistory => tickets::history;
    read list_habits: ListHabits => habits::list;
    change save_habit: SaveHabit => habits::save;
    change delete_habit: DeleteHabit => habits::delete;
    change check_habit: CheckHabit => habits::check;
    read list_notices: ListNotices => notices::list;
    change see_notices: SeenNotices => notices::seen;
}

impl Tacktick {
    /// Always needs the network, as the ticket gets a new number.
    pub async fn ticket_to_board(&self, r: TicketToBoard) -> Result<TicketInfo> {
        self.on_server(&[], r).await
    }
    async fn delete_or_replace(&self, spaces: &[SpaceId], r: DeletePart, f: fn(&Edit, DeletePart) -> Result<()>) -> Result<()> {
        // The server gets what was deleted first, and would find the status in use.
        if r.instead.is_some() { self.on_server(spaces, r).await } else { self.change(spaces, r, f).await }
    }
    async fn attach_or_ask(&self, spaces: &[SpaceId], r: Attach, f: fn(&Edit, Attach) -> Result<()>) -> Result<()> {
        let key = r.file.key();
        let there = self.read(&[], r.clone(), move |s, _| Ok(tacktick_core::store::Rows::get::<TicketFileRow>(s, &key)?.is_some())).await?;
        if r.remove || there { self.change(spaces, r, f).await } else { self.on_server(spaces, r).await }
    }
    async fn get_or_ask(&self, spaces: &[SpaceId], r: GetTicket, f: fn(&Copy, GetTicket) -> Result<TicketDetails>) -> Result<TicketDetails> {
        match self.read(spaces, r.clone(), f).await {
            // By its id, it would be here.
            Err(e) if e.code == "tacktick.not_found" && r.ticket.contains('-') => self.w.call_in(r, spaces).await.map_err(|_| e),
            done => done,
        }
    }
    async fn history_or_ask(&self, spaces: &[SpaceId], r: TicketHistory, f: fn(&Copy, TicketHistory) -> Result<HistoryPage>) -> Result<HistoryPage> {
        let (here, complete) = self
            .read(spaces, r.clone(), move |s, r| {
                let (first, created) = (now() - ACTIVITY, find::ticket(s, &r.ticket)?.0.created_at);
                let page = f(s, r)?;
                let end = page.next.as_ref().and_then(|n| n.split_once('.')).and_then(|n| n.0.parse::<i64>().ok());
                Ok((page, created > first || end.is_some_and(|at| at > first)))
            })
            .await?;
        if complete { Ok(here) } else { Ok(self.w.call_in(r, spaces).await.unwrap_or(here)) }
    }
}
