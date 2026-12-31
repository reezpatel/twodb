//! Which methods are answered here, and how.
use crate::{Engage, store::{Copy, Edit, SEND_FIRST}};
use engage_api::*;
use engage_core::rules::{MINUTE, accounts, calendars, contacts, drafts, events, now, order, reminders, search, sms, store::NEEDS_SERVER, threads};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::time::Duration;
use twodb_contract::{Method, Request, Spaces, prelude::*};

/// Another edit may come in while the first is sent.
const TRIES: usize = 3;
/// The note with the providers. Only the server knows them.
const PROVIDERS: &str = "engage.providers";
/// They are asked for again after this time, and the first time, the menus wait so long for them.
const FRESH: i64 = 10 * MINUTE;
const PATIENCE: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
struct Known {
    at: i64,
    all: Vec<ProviderInfo>,
}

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
pub(crate) async fn blocking<T: std::marker::Send + 'static>(f: impl FnOnce() -> Result<T> + std::marker::Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}

impl Engage {
    /// An edit that is not for a method.
    pub(crate) fn edit<T>(&self, spaces: &[SpaceId], f: impl FnOnce(&Edit, &twodb_client::Tx) -> Result<T>) -> Result<T> {
        self.w.edit(|tx| {
            let tx = tx.in_spaces(spaces);
            let edit = Edit::new(&tx)?;
            let done = f(&edit, &tx)?;
            edit.finish().map(|_| done)
        })
    }
    async fn read<M: Method, T: std::marker::Send + 'static>(&self, spaces: &[SpaceId], r: M, f: impl FnOnce(&Copy, M) -> Result<T> + std::marker::Send + 'static) -> Result<T> {
        let (w, spaces) = (self.w.clone(), scope::<M>(spaces)?);
        blocking(move || w.read(|rows| f(&Copy(&rows.in_spaces(&spaces)), r))).await
    }
    /// If the server has to know older edits first, they are sent. And what only the server can do, it does.
    async fn change<M: Method + Clone>(&self, spaces: &[SpaceId], r: M, f: fn(&Edit, M) -> Result<M::Output>) -> Result<M::Output> {
        let wanted = scope::<M>(spaces)?;
        for n in 1.. {
            let (me, wanted, r2) = (self.clone(), wanted.clone(), r.clone());
            match blocking(move || me.edit(&wanted, |s, _| f(s, r2))).await {
                Err(e) if e.code == NEEDS_SERVER => return self.on_server(spaces, r).await,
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
        let done = self.w.call_in(r, &self.or_all::<M>(spaces).await?).await?;
        // It is done, whether that can be seen here at once or not.
        let _ = self.w.sync_now().await;
        Ok(done)
    }

    /// Here no selected space means all, but the server wants to hear which.
    async fn or_all<M: Method>(&self, spaces: &[SpaceId]) -> Result<Vec<SpaceId>> {
        if !spaces.is_empty() || M::SPACES.is_some() {
            return Ok(spaces.to_vec());
        }
        let w = self.w.clone();
        blocking(move || Ok(w.read(|r| r.spaces())?.into_iter().map(|s| s.0).collect())).await
    }

    fn known_providers(&self) -> Result<Option<Known>> {
        Ok(self.w.read(|r| r.note(PROVIDERS))?.and_then(|n| serde_json::from_str(&n).ok()))
    }
    async fn ask_providers(&self) -> Result<Vec<ProviderInfo>> {
        let all = self.w.call_in(Start {}, &self.or_all::<Start>(&[]).await?).await?.providers;
        let (me, note) = (self.clone(), serde_json::to_string(&Known { at: now(), all: all.clone() }).map_err(Error::internal)?);
        blocking(move || me.w.edit(|tx| tx.set_note(PROVIDERS, Some(&note)))).await?;
        Ok(all)
    }
    async fn start_with_providers(&self, spaces: &[SpaceId], r: Start, f: fn(&Copy, Vec<ProviderInfo>) -> Result<Overview>) -> Result<Overview> {
        let me = self.clone();
        let providers = match blocking(move || me.known_providers()).await? {
            Some(k) => {
                if (now() - k.at).abs() > FRESH {
                    let me = self.clone();
                    tokio::spawn(async move { drop(me.ask_providers().await) });
                }
                k.all
            }
            None => tokio::time::timeout(PATIENCE, self.ask_providers()).await.ok().and_then(Result::ok).unwrap_or_default(),
        };
        self.read(spaces, r, move |s, _| f(s, providers)).await
    }
}

macro_rules! methods {
    ($($(#[$doc:meta])* $how:ident $name:ident: $request:ident $(=> $f:path)?;)*) => {
        impl Engage {
            $($(#[$doc])*
            pub async fn $name(&self, r: $request) -> Result<<$request as Returns>::Output> {
                self.$how(&self.w.selected_spaces(), r $(, |s, r| $f(s, r))?).await
            })*

            /// The same in these spaces instead of the selected ones.
            pub async fn call_json_in(&self, method: &str, params: Json, spaces: &[SpaceId]) -> Result<Json> {
                if method.starts_with(crate::device::PREFIX) {
                    return self.call_device(&method[crate::device::PREFIX.len()..], params).await;
                }
                match method {
                    $(<$request as Request>::NAME => {
                        let done = self.$how(spaces, read::<$request>(params)? $(, |s, r| $f(s, r))?).await?;
                        serde_json::to_value(done).map_err(Error::internal)
                    })*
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
    /// The providers are those the server had last. Without them, `providers` is empty.
    start_with_providers start: Start => accounts::start;
    change save_preference: SavePreference => order::save_preference;
    /// Switching calendars or contacts on or off needs the network.
    change save_account: SaveAccount => accounts::save;
    on_server refresh: RefreshAccounts;
    on_server remove_account: RemoveAccount;
    change save_identity: SaveIdentity => accounts::save_identity;
    /// Needs the network if a draft with it was not sent to the server yet.
    change delete_identity: DeleteIdentity => accounts::delete_identity;
    read list_threads: ListThreads => threads::list;
    read get_thread: GetThread => threads::get;
    change change_threads: ChangeThreads => threads::change;
    change trash_message: TrashMessage => threads::trash;
    on_server unsubscribe: Unsubscribe;
    read search: Search => search::search;
    read list_drafts: ListDrafts => drafts::list;
    change save_draft: SaveDraft => drafts::save;
    change attach: Attach => drafts::attach;
    /// Without `at`, the seconds for undoing begin when the server gets it.
    change send_draft: SendDraft => drafts::send;
    /// Needs the network once the server has it.
    change undo_send: UndoSend => drafts::undo;
    /// Needs the network if the server has it already, and it is waiting there to be sent.
    change delete_draft: DeleteDraft => drafts::delete;
    on_server send_mail: SendMail;
    change save_label: SaveLabel => order::save_label;
    /// Needs the network if an unsent edit is about it.
    change delete_label: DeleteLabel => order::delete_label;
    read list_rules: ListRules => order::list_rules;
    change save_rule: SaveRule => order::save_rule;
    change delete_rule: DeleteRule => order::delete_rule;
    on_server run_rule: RunRule;
    read suggest_people: SuggestPeople => order::suggest;
    read list_senders: ListSenders => order::list_senders;
    change save_sender: SaveSender => order::save_sender;
    change save_calendar: SaveCalendar => calendars::save;
    on_server add_calendar_link: AddCalendarLink;
    /// Needs the network if an unsent edit is about it.
    change delete_calendar: DeleteCalendar => calendars::delete;
    change share_calendar: ShareCalendar => calendars::share;
    change view_calendar: ViewCalendar => calendars::view;
    read list_events: ListEvents => events::list;
    read get_event: GetEvent => events::get;
    read list_reminders: ListReminders => reminders::list;
    /// Needs the network for telling guests, and for another time of a series in which days were changed.
    change save_event: SaveEvent => events::save;
    /// Needs the network for telling guests, and for ending a series before days that were changed.
    change delete_event: DeleteEvent => events::delete;
    on_server answer_invite: AnswerInvite;
    read list_contacts: ListContacts => contacts::list;
    read get_contact: GetContact => contacts::get;
    change save_contact: SaveContact => contacts::save;
    change delete_contact: DeleteContact => contacts::delete;
    on_server merge_contacts: MergeContacts;
    change save_group: SaveGroup => contacts::save_group;
    change delete_group: DeleteGroup => contacts::delete_group;
    read list_sms_threads: ListSmsThreads => sms::threads;
    read get_sms_thread: GetSmsThread => sms::thread;
    read list_sms: ListSms => sms::list;
    change send_sms: SendSms => sms::send;
    change change_sms_threads: ChangeSmsThreads => sms::change;
    change delete_sms: DeleteSms => sms::delete;
    change save_line: SaveLine => sms::save_line;
}
