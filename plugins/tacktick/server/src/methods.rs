//! Answers the methods. What they do is in `tacktick-core`, so an app without a network does the same.
use crate::{Cx, Tacktick, Tx, move_ticket, store::Store};
use tacktick_core::{boards, habits, lists, notices, tickets};
use twodb_sdk::prelude::*;

async fn run<T: Send + 'static>(cx: Cx, f: impl FnOnce(&Store) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(move |tx: &Tx| f(&Store(tx))).await
}
pub fn register(r: &mut Registrar<Tacktick>) {
    macro_rules! methods {
        ($($f:path)*) => {
            $(r.method(|cx, request| run(cx, |s| $f(s, request)));)*
        };
    }
    methods! {
        boards::start boards::create_board boards::save_board boards::move_board boards::delete_board boards::save_part boards::delete_part
        lists::list lists::smart lists::between
        tickets::get tickets::create tickets::quick_add tickets::change_tickets tickets::place_ticket tickets::delete tickets::link tickets::watch tickets::save_item tickets::save_url
        tickets::attach tickets::comment tickets::delete_comment tickets::history
        habits::list habits::save habits::delete habits::check
        notices::list notices::seen notices::save_preference
    }
    r.method(move_ticket::to_board);
}
