#![doc = include_str!("../README.md")]
mod activity;
mod follow;
mod methods;
mod move_ticket;
mod store;
mod tables;
mod upkeep;

use tacktick_api::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Tacktick, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Tacktick>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Tacktick>;

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;

impl Plugin for Tacktick {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::CounterRow>();
        r.table::<tables::OldNameRow>();
        r.table::<tables::ToldRow>();
        r.table::<tables::WantedRow>();
        r.search::<TicketRow>().text(TicketRow::TITLE).text(TicketRow::DESCRIPTION);
        r.search::<CommentRow>().text(CommentRow::TEXT);
        store::register(r);
        follow::register(r);
        methods::register(r);
        upkeep::register(r);
    }
}
