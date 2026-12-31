//! Answers the methods that need nothing but the tables. What they do is in `engage-core`, so an app without a network does the
//! same.
use crate::{Cx, Engage, store::Store, thinking};
use engage_api::*;
use engage_core::rules::{accounts, calendars, contacts, drafts, events, order, reminders, sms, store::Rows, threads};
use twodb_sdk::prelude::*;

async fn run<T: std::marker::Send + 'static>(cx: Cx, f: impl FnOnce(&Store) -> Result<T> + std::marker::Send + 'static) -> Result<T> {
    cx.db().tx(move |tx| f(&Store(tx))).await
}
pub fn register(r: &mut Registrar<Engage>) {
    macro_rules! methods {
        ($($f:path)*) => {
            $(r.method(|cx, request| run(cx, |s| $f(s, request)));)*
        };
    }
    methods! {
        accounts::save accounts::save_identity accounts::delete_identity
        threads::list threads::get threads::change threads::trash threads::mail
        drafts::list drafts::save drafts::undo drafts::delete
        order::save_preference order::save_label order::delete_label order::list_rules order::save_rule order::delete_rule order::suggest order::list_senders order::save_sender
        calendars::save calendars::delete calendars::share calendars::view
        events::get events::save events::delete
        contacts::list contacts::get contacts::save contacts::delete contacts::save_group contacts::delete_group
        sms::threads sms::thread sms::list sms::get sms::send sms::change sms::delete sms::save_line
    }
    r.method(list_events);
    r.method(list_reminders);
}

// Working out the times takes longer than reading, so others can use the tables meanwhile.

async fn list_events(cx: Cx, r: ListEvents) -> Result<Vec<Occurrence>> {
    let (from, until) = (r.from, r.until);
    let rows = run(cx, move |s| events::wanted(s, &r)).await?;
    thinking(move || events::shown(&rows, from, until)).await
}
async fn list_reminders(cx: Cx, r: ListReminders) -> Result<Vec<Reminder>> {
    let (from, until) = reminders::window(&r);
    let seen = run(cx, move |s| reminders::seen(s, s.user()?, from, until)).await?;
    thinking(move || reminders::due(&seen, from, until)).await
}
