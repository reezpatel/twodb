#![doc = include_str!("../README.md")]
mod contacts;
mod device;
mod files;
mod methods;
mod refused;
mod sms;
mod store;

pub use contacts::{ContactChanges, PhoneContact, PhoneFields, PhoneValue};
pub use device::{AskNews, FileToSend, NewMail, News, TakenSms};
pub use engage_api as api;
pub use refused::Refused;
pub use sms::{PhoneSms, SmsReport};
pub use twodb_client::{Settings, Workspace};

use engage_api::*;
use serde_json::Value as Json;
use twodb_client::Search as Words;
use twodb_contract::prelude::*;

/// Adds the tables of Engage and their search. It looks into the same columns as the server.
pub fn settings(s: Settings) -> Settings {
    let mail = Words::<MessageRow>::new().text(MessageRow::SUBJECT).text(MessageRow::SENDER).text(MessageRow::RECIPIENTS).text(MessageRow::CC).text(MessageBodyRow::TEXT);
    let events = Words::<EventRow>::new().text(EventRow::TITLE).text(EventRow::LOCATION).text(EventRow::DESCRIPTION).text(EventRow::GUESTS).text(EventRow::ORGANIZER);
    let contacts = Words::<ContactRow>::new().text(ContactRow::NAME).text(ContactRow::COMPANY).text(ContactRow::JOB).text(ContactRow::NOTES);
    let sms = Words::<SmsRow>::new().text(SmsRow::BODY).text(SmsRow::NUMBER);
    s.contract::<Contract>().search(mail).search(events).search(contacts).search(sms)
}

/// Engage in one workspace on this device. Clones are the same one.
#[derive(Clone)]
pub struct Engage {
    w: Workspace,
}
impl Engage {
    /// The workspace must come from a client that was opened with [`settings`].
    pub fn new(w: Workspace) -> Engage {
        Engage { w }
    }
    /// For everything that is not about Engage: sync, its state, watching tables, selected spaces.
    pub fn workspace(&self) -> &Workspace {
        &self.w
    }
    /// For screens: answers a method on the device, or passes it on to the server, in the selected spaces.
    pub async fn call_json(&self, method: &str, params: Json) -> Result<Json> {
        self.call_json_in(method, params, &self.w.selected_spaces()).await
    }
    /// The next reminders after this moment (milliseconds since 1970), the first at the top. As if nothing changes until then: ask
    /// again after every change of an event, calendar or the settings, and when the last one has come. At most 60 days ahead.
    /// `zone` (`Asia/Kolkata`) is that of the device, for a user without settings.
    pub fn reminders(&self, after: i64, count: usize, zone: &str) -> Result<Vec<Reminder>> {
        self.w.read(|r| engage_core::rules::reminders::next(&store::Copy(&r.in_spaces(&[])), after, count, zone))
    }
}
