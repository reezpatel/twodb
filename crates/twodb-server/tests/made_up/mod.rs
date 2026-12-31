//! A made-up Engage: all methods of the contract, with sample data in memory. Only what belongs to files
//! is also in the database, because the server itself looks there. And a made-up S3 that is as strict
//! with browsers as a real one.
mod run;
mod sample;
mod storage;
pub use run::in_a_browser;
pub use sample::World;
pub use storage::storage;

use engage_api::*;
use std::sync::{Mutex, MutexGuard, OnceLock};
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Engage, inline = "id = 'engage'\nversion = '0.1.0'\ncapabilities = ['db', 'blob', 'queue']\nscope.spaces = 'multi'");

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
static WORLD: OnceLock<Mutex<World>> = OnceLock::new();
/// The address of the made-up S3, and of the page that must never be asked.
pub static STORAGE: OnceLock<String> = OnceLock::new();
pub static TRAP: OnceLock<String> = OnceLock::new();

pub fn world() -> MutexGuard<'static, World> {
    WORLD.get().expect("somebody opened Engage").lock().unwrap_or_else(|e| e.into_inner())
}
/// The data belongs to the first user and is in the first space.
fn open(cx: &Cx<Engage>) -> Result<MutexGuard<'static, World>> {
    let user = cx.user()?;
    let space = cx.scope().spaces.first().copied();
    let w = WORLD.get_or_init(|| Mutex::new(World::new(user, space.expect("the first call has a space"))));
    let mut w = w.lock().unwrap_or_else(|e| e.into_inner());
    if w.user != user {
        return Err(Error::new("engage.not_found", "This is not yours."));
    }
    w.calls += 1;
    w.time_passes();
    if w.fail_all {
        return Err(invalid("The server has a problem right now."));
    }
    Ok(w)
}
async fn slowly() {
    let ms = WORLD.get().map_or(0, |w| w.lock().unwrap_or_else(|e| e.into_inner()).slow);
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
}
fn missing() -> Error {
    Error::new("engage.not_found", "It does not exist any more.")
}
fn invalid(why: &'static str) -> Error {
    Error::new("engage.invalid", why)
}
/// What follows `after`, which is the id of the last one.
fn page<T: Clone, K: ToString>(all: Vec<T>, id: impl Fn(&T) -> K, after: Option<String>, count: u32) -> (Vec<T>, Option<String>) {
    let start = after.map_or(0, |a| all.iter().position(|x| id(x).to_string() == a).map_or(all.len(), |i| i + 1));
    let end = (start + count.clamp(1, 200) as usize).min(all.len());
    let next = (end < all.len()).then(|| id(&all[end - 1]).to_string());
    (all[start..end].to_vec(), next)
}
/// Replaces the row with the same id, or adds it.
fn put<T, K: PartialEq>(all: &mut Vec<T>, new: T, id: impl Fn(&T) -> K) {
    match all.iter_mut().find(|x| id(x) == id(&new)) {
        Some(old) => *old = new,
        None => all.push(new),
    }
}

impl Plugin for Engage {
    fn register(r: &mut Registrar<Self>) {
        mail(r);
        writing(r);
        settings(r);
        calendar(r);
        people(r);
        sms(r);
        // The contract has them; the server wants to see each one.
        r.job(async |_: Cx<Engage>, _: Fetch| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: Import| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: engage_api::Send| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: SyncCalendars| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: SyncContacts| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: ReadLink| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: Remind| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: ApplyRule| Ok::<_, Error>(()));
        r.job(async |_: Cx<Engage>, _: Clear| Ok::<_, Error>(()));
    }
}

fn mail(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, _: Start| {
        let spaces = cx.scope().spaces.clone();
        Ok(open(&cx)?.overview(&spaces))
    });
    r.method(async |cx: Cx<Engage>, q: ListThreads| {
        let spaces = cx.scope().spaces.clone();
        let w = open(&cx)?;
        if q.view == "broken" {
            return Err(invalid("There is no such list."));
        }
        let all: Vec<ThreadInfo> = w.threads.iter().filter(|t| w.shown(t, &q, &spaces)).map(|t| w.info(t)).collect();
        let (threads, next) = page(all, |t| t.thread.id, q.after, q.count);
        Ok(ThreadPage { threads, next })
    });
    r.method(async |cx: Cx<Engage>, q: GetThread| open(&cx)?.details(q.id, q.older_texts).ok_or_else(missing));
    r.method(async |cx: Cx<Engage>, q: GetMail| {
        let w = open(&cx)?;
        let message = w.messages.iter().find(|m| m.id == q.id).cloned().ok_or_else(missing)?;
        let text = w.messages.iter().find(|m| m.id == q.id).map(|m| m.snippet.clone()).unwrap_or_default();
        let attachments = w.attachments.iter().filter(|a| a.message_id == q.id).cloned().collect();
        Ok(Mail { message, text, attachments })
    });
    r.method(async |cx: Cx<Engage>, q: ChangeThreads| {
        slowly().await;
        let once = std::mem::take(&mut open(&cx)?.slow_once);
        tokio::time::sleep(std::time::Duration::from_millis(once)).await;
        open(&cx)?.changes.push(q.clone());
        let mut w = open(&cx)?;
        if q.ids.is_empty() || q.ids.len() > 500 {
            return Err(invalid("Choose 1 to 500 conversations."));
        }
        if w.fail_changes {
            return Err(Error::new("engage.cannot_connect", "The change was refused by the test."));
        }
        if q.ids.iter().any(|id| !w.threads.iter().any(|t| t.id == *id)) {
            return Err(missing());
        }
        for id in q.ids {
            let t = w.threads.iter_mut().find(|t| t.id == id).unwrap();
            if let Some(p) = &q.place {
                (t.place, t.placed_for) = (p.clone(), t.last_at);
            }
            if let Some(read) = q.read {
                t.seen_at = if read { t.last_at } else { 0 };
            }
            t.starred = q.starred.unwrap_or(t.starred);
            t.muted = q.muted.unwrap_or(t.muted);
            match q.snooze {
                Some(Snooze::Until { at }) => t.snoozed_until = Some(at),
                Some(Snooze::Never) => t.snoozed_until = None,
                None => {}
            }
            let labels = w.thread_labels.entry(id).or_default();
            labels.retain(|l| !q.remove_labels.contains(l));
            for l in &q.add_labels {
                if !labels.contains(l) {
                    labels.push(*l);
                }
            }
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: TrashMessage| {
        open(&cx)?.messages.iter_mut().find(|m| m.id == q.id).map(|m| m.trashed = !q.back).ok_or_else(missing)
    });
    r.method(async |cx: Cx<Engage>, q: OpenOriginal| {
        drop(open(&cx)?);
        Ok(storage::link("original.eml", &q.id.to_string()))
    });
    r.method(async |cx: Cx<Engage>, q: LoadImage| {
        let mut w = open(&cx)?;
        w.images.push(q.url.clone());
        // It must not be asked for anything that is no picture from the internet.
        if !q.url.starts_with("http") {
            return Err(invalid("Only pictures from the internet."));
        }
        Ok(LoadedImage { kind: "image/png".into(), data: sample::PICTURE.into() })
    });
    r.method(async |cx: Cx<Engage>, q: Unsubscribe| {
        let mut w = open(&cx)?;
        w.unsubscribed.push(q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: OpenAttachment| {
        let w = open(&cx)?;
        let a = w.attachments.iter().find(|a| a.message_id == q.message && a.id == q.id).ok_or_else(missing)?;
        Ok(storage::link(&a.name, &a.kind))
    });
    r.method(async |cx: Cx<Engage>, q: Search| {
        let spaces = cx.scope().spaces.clone();
        let w = open(&cx)?;
        let words: Vec<String> = q.text.to_lowercase().split_whitespace().map(Into::into).collect();
        let has = |text: String| {
            let text = text.to_lowercase();
            words.iter().all(|w| text.contains(w.split_once(':').map_or(&**w, |x| x.1)))
        };
        let wanted = |k: &str| q.kinds.iter().any(|x| x == k);
        let found: Vec<ThreadInfo> = w
            .threads
            .iter()
            .filter(|t| wanted("mail") && t.place != "trash" && t.place != "spam" && w.in_spaces(t.account_id, &spaces))
            .filter(|t| has(format!("{} {} {}", t.subject, t.snippet, t.people.0.iter().map(|p| format!("{} {}", p.name, p.address)).collect::<String>())))
            .map(|t| w.info(t))
            .collect();
        let (threads, next) = page(found, |t| t.thread.id, q.after, q.count);
        Ok(Found {
            threads,
            events: w.events.iter().filter(|e| wanted("events") && has(format!("{} {:?}", e.title, e.guests))).cloned().collect(),
            contacts: w.contacts.iter().filter(|c| wanted("contacts") && has(sample::contact_text(c))).map(|c| c.contact.clone()).collect(),
            sms: w.sms.iter().filter(|s| wanted("sms") && has(format!("{} {}", s.body, s.number))).cloned().collect(),
            next,
        })
    });
}

fn writing(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, _: ListDrafts| {
        let w = open(&cx)?;
        let files = |d: &DraftRow| w.draft_files.iter().filter(|f| f.draft_id == d.id).cloned().collect();
        Ok(w.drafts.iter().filter(|d| d.state != "sent").map(|d| DraftDetails { draft: d.clone(), files: files(d) }).collect())
    });
    r.method(async |cx: Cx<Engage>, q: SaveDraft| {
        slowly().await;
        let (new, is_new) = {
            let mut w = open(&cx)?;
            if w.fail_saves {
                return Err(invalid("The disk is full."));
            }
            let old = w.drafts.iter().find(|d| d.id == q.draft.id);
            match old {
                Some(d) if d.state != "draft" && d.state != "failed" => return Err(Error::new("engage.already_sent", "It is on its way already.")),
                Some(d) if Some(d.edited_at) != q.read_at => return Err(Error::new("engage.draft_changed", "It was edited somewhere else.")),
                None if q.read_at.is_some() => return Err(missing()),
                _ => {}
            }
            if !w.accounts.iter().any(|a| a.id == q.draft.account_id) {
                return Err(invalid("The account does not exist."));
            }
            let last = old.map_or(0, |d| d.edited_at);
            let new = DraftRow { edited_at: now().max(last + 1), state: "draft".into(), problem: None, send_at: None, owner_id: w.user, ..q.draft };
            let is_new = old.is_none();
            put(&mut w.drafts, new.clone(), |d| d.id);
            w.saves += 1;
            (new, is_new)
        };
        if is_new {
            cx.db().insert(&new).await?;
        }
        Ok(new)
    });
    r.method(async |cx: Cx<Engage>, q: Attach| {
        {
            let mut w = open(&cx)?;
            if !w.drafts.iter().any(|d| d.id == q.file.draft_id) {
                return Err(missing());
            }
            if q.file.size > 25_000_000 {
                return Err(Error::new("engage.too_large", "The provider takes at most 25 MB."));
            }
            w.draft_files.retain(|f| f.id != q.file.id);
            if !q.remove {
                w.draft_files.push(q.file.clone());
            }
        }
        if q.remove { cx.db().delete::<DraftFileRow>((q.file.draft_id, q.file.id)).await } else { cx.db().insert(&q.file).await }
    });
    r.method(async |cx: Cx<Engage>, q: SendDraft| {
        let mut w = open(&cx)?;
        let undo = w.preference.undo_seconds * 1000;
        let d = w.drafts.iter_mut().find(|d| d.id == q.id).ok_or_else(missing)?;
        if d.recipients.0.is_empty() && d.cc.0.is_empty() && d.bcc.0.is_empty() {
            return Err(invalid("Nobody would get it."));
        }
        (d.state, d.send_at) = ("queued".into(), Some(q.at.unwrap_or(now() + undo)));
        Ok(d.clone())
    });
    r.method(async |cx: Cx<Engage>, q: UndoSend| {
        let mut w = open(&cx)?;
        let d = w.drafts.iter_mut().find(|d| d.id == q.id).ok_or_else(missing)?;
        if d.state != "queued" {
            return Err(Error::new("engage.already_sent", "It was sent already."));
        }
        (d.state, d.send_at, d.edited_at) = ("draft".into(), None, d.edited_at + 1);
        Ok(d.clone())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteDraft| {
        let mut w = open(&cx)?;
        w.drafts.retain(|d| d.id != q.id);
        w.draft_files.retain(|f| f.draft_id != q.id);
        Ok(())
    });
    r.method(async |_: Cx<Engage>, _: SendMail| Err(invalid("Not for the website.")));
    r.method(async |cx: Cx<Engage>, q: SuggestPeople| {
        let (w, text) = (open(&cx)?, q.text.to_lowercase());
        let people = w.contacts.iter().flat_map(|c| {
            c.values.iter().filter(|v| v.kind == "email").map(|v| Person { name: c.contact.name.clone(), address: v.value.clone() })
        });
        Ok(people.filter(|p| format!("{} {}", p.name, p.address).to_lowercase().contains(&text)).take(8).collect())
    });
}

fn settings(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, q: SavePreference| {
        open(&cx)?.preference = q.preference;
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: BeginAccount| {
        let mut w = open(&cx)?;
        if q.from_app || q.provider != "gmail" {
            return Err(invalid("The website begins it, for gmail."));
        }
        w.signing_in = Some((q.account, cx.scope().spaces[0]));
        // Not Google, but it comes back the same way.
        Ok(Begun { id: "state-1".into(), url: format!("{}/google?state=state-1", TRAP.get().unwrap()), app_url: None })
    });
    r.method(async |cx: Cx<Engage>, q: FinishAccount| {
        let mut w = open(&cx)?;
        let (account, space) = w.signing_in.take().filter(|_| q.state == "state-1" && q.code == "good").ok_or(Error::new("engage.sign_in_expired", "This sign-in is over. Begin again."))?;
        if let Some(a) = w.accounts.iter_mut().find(|a| Some(a.id) == account) {
            (a.state, a.problem, a.access_until) = ("ready".into(), None, Some(now() + 7 * sample::DAY));
            return Ok(a.clone());
        }
        let a = AccountRow { provider: "gmail".into(), ..sample::account(w.user, "new@gmail.example", "New", "#c4603a") };
        w.space_of.insert(a.id, space);
        w.accounts.push(a.clone());
        Ok(a)
    });
    r.method(async |cx: Cx<Engage>, q: AddImap| {
        let mut w = open(&cx)?;
        if q.password != "good" {
            return Err(Error::new("engage.cannot_connect", "The mail server refuses the password."));
        }
        if let Some(a) = w.accounts.iter_mut().find(|a| Some(a.id) == q.account) {
            assert_eq!((&*q.user, &*q.imap.host, &*q.smtp.host), ("me-at-work", "imap.work.example", "smtp.work.example"), "as last time");
            (a.state, a.problem) = ("ready".into(), None);
            return Ok(a.clone());
        }
        let a = AccountRow { state: "importing".into(), to_import: 1000, ..sample::account(w.user, &q.address, &q.name, "#3f8a5c") };
        w.space_of.insert(a.id, cx.scope().spaces[0]);
        w.accounts.push(a.clone());
        Ok(a)
    });
    r.method(async |cx: Cx<Engage>, q: GetServers| {
        let w = open(&cx)?;
        w.accounts.iter().find(|a| a.id == q.id).ok_or_else(missing)?;
        let server = |host: &str, port| MailServer { host: host.into(), port, security: Security::Tls };
        Ok(ImapServers { user: "me-at-work".into(), imap: server("imap.work.example", 993), smtp: server("smtp.work.example", 465) })
    });
    r.method(async |cx: Cx<Engage>, q: SaveAccount| {
        let mut w = open(&cx)?;
        let a = w.accounts.iter_mut().find(|a| a.id == q.id).ok_or_else(missing)?;
        a.name = q.name.unwrap_or(a.name.clone());
        a.color = q.color.unwrap_or(a.color.clone());
        a.signature = q.signature.unwrap_or(a.signature.clone());
        a.notify = q.notify.unwrap_or(a.notify.clone());
        a.calendars = q.calendars.unwrap_or(a.calendars);
        a.contacts = q.contacts.unwrap_or(a.contacts);
        Ok(a.clone())
    });
    r.method(async |cx: Cx<Engage>, _: RefreshAccounts| {
        let mut w = open(&cx)?;
        w.refreshed += 1;
        if w.refreshed == 1 {
            w.receive("Fresh Sender", "Came with the refresh");
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: RemoveAccount| {
        let mut w = open(&cx)?;
        w.accounts.retain(|a| a.id != q.id);
        w.threads.retain(|t| t.account_id != q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: SaveIdentity| {
        put(&mut open(&cx)?.identities, q.identity, |i| i.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteIdentity| {
        open(&cx)?.identities.retain(|i| i.id != q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: SaveLabel| {
        put(&mut open(&cx)?.labels, q.label, |l| l.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteLabel| {
        let mut w = open(&cx)?;
        w.labels.retain(|l| l.id != q.id);
        w.thread_labels.values_mut().for_each(|all| all.retain(|l| *l != q.id));
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, _: ListRules| Ok(open(&cx)?.rules.clone()));
    r.method(async |cx: Cx<Engage>, q: SaveRule| {
        if q.rule.conditions.0.is_empty() || q.rule.actions.0.is_empty() {
            return Err(invalid("A rule needs a condition and an action."));
        }
        put(&mut open(&cx)?.rules, q.rule, |x| x.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteRule| {
        open(&cx)?.rules.retain(|x| x.id != q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: RunRule| {
        open(&cx)?.rules_run.push(q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, _: ListSenders| {
        let w = open(&cx)?;
        let mut all: Vec<SenderRow> = vec![];
        for (address, show_images, blocked) in &w.senders {
            if !all.iter().any(|s| s.address == *address) {
                all.push(SenderRow { id: Id::derived("sender", address), owner_id: w.user, address: address.clone(), name: String::new(), written: 0, last_at: 0, show_images: false, blocked: false });
            }
            let s = all.iter_mut().find(|s| s.address == *address).unwrap();
            (s.show_images, s.blocked) = (show_images.unwrap_or(s.show_images), blocked.unwrap_or(s.blocked));
        }
        all.retain(|s| s.show_images || s.blocked);
        Ok(all)
    });
    r.method(async |cx: Cx<Engage>, q: SaveSender| {
        open(&cx)?.senders.push((q.address, q.show_images, q.blocked));
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, _: GetGoogle| {
        let w = open(&cx)?;
        Ok(GoogleSetup { server_client: None, client_id: w.google.clone(), has_secret: w.google.is_some(), back: "https://twodb.example.com/engage/connected".into() })
    });
    r.method(async |cx: Cx<Engage>, q: SaveGoogle| {
        open(&cx)?.google = Some(q.client_id);
        Ok(())
    });
}

fn calendar(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, q: SaveCalendar| {
        let mut w = open(&cx)?;
        let c = CalendarRow { owner_id: w.user, ..q.calendar };
        if !w.calendars.iter().any(|x| x.id == c.id) {
            let view = CalendarMemberRow { calendar_id: c.id, user_id: w.user, color: None, shown: true, reminders: Json(vec![10]) };
            w.calendar_views.push(view);
        }
        put(&mut w.calendars, c.clone(), |x| x.id);
        Ok(c)
    });
    r.method(async |cx: Cx<Engage>, q: AddCalendarLink| {
        let mut w = open(&cx)?;
        if !q.url.ends_with(".ics") {
            return Err(Error::new("engage.not_a_calendar", "The link gives no calendar."));
        }
        let c = CalendarRow { read_only: true, from_link: true, checked_at: Some(now()), ..sample::calendar(w.user, q.name.as_deref().unwrap_or("Holidays"), &q.color) };
        let view = CalendarMemberRow { calendar_id: c.id, user_id: w.user, color: None, shown: true, reminders: Json(vec![]) };
        w.calendar_views.push(view);
        w.calendars.push(c.clone());
        Ok(c)
    });
    r.method(async |cx: Cx<Engage>, q: DeleteCalendar| {
        let mut w = open(&cx)?;
        w.calendars.retain(|c| c.id != q.id);
        w.events.retain(|e| e.calendar_id != q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: ShareCalendar| {
        let mut w = open(&cx)?;
        let c = w.calendars.iter_mut().find(|c| c.id == q.id).ok_or_else(missing)?;
        c.for_everybody = q.everybody;
        let me = w.user;
        w.calendar_views.retain(|v| v.calendar_id != q.id || v.user_id == me);
        for user_id in q.with {
            w.calendar_views.push(CalendarMemberRow { calendar_id: q.id, user_id, color: None, shown: true, reminders: Json(vec![]) });
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: ViewCalendar| {
        put(&mut open(&cx)?.calendar_views, q.view, |v| (v.calendar_id, v.user_id));
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: ListEvents| {
        let w = open(&cx)?;
        if q.until - q.from > 400 * sample::DAY || q.until <= q.from {
            return Err(invalid("Ask for up to 400 days."));
        }
        let mut all = w.occurrences(q.from, q.until);
        all.retain(|o| q.calendars.is_empty() || q.calendars.contains(&o.event.calendar_id));
        Ok(all)
    });
    r.method(async |cx: Cx<Engage>, q: GetEvent| open(&cx)?.events.iter().find(|e| e.id == q.id).cloned().ok_or_else(missing));
    r.method(async |_: Cx<Engage>, _: ListReminders| Ok(vec![]));
    r.method(async |cx: Cx<Engage>, q: SaveEvent| {
        let mut w = open(&cx)?;
        let e = q.event;
        if e.title.is_empty() || e.ends_at < e.starts_at {
            return Err(invalid("The title is missing, or it ends before it starts."));
        }
        if w.calendars.iter().any(|c| c.id == e.calendar_id && c.read_only) {
            return Err(Error::new("engage.read_only", "This calendar can only be read."));
        }
        w.saved_events.push((q.which.clone(), q.tell_guests));
        match q.which {
            Which::All => put(&mut w.events, e.clone(), |x| x.id),
            Which::OnlyThis { starts_at } => {
                w.events.iter_mut().find(|x| x.id == e.id).ok_or_else(missing)?.skipped.0.push(starts_at);
                w.events.push(EventRow { id: Id::new(), series_id: Some(e.id), instead_of: Some(starts_at), repeats: None, ..e.clone() });
            }
            Which::FromHere { starts_at } => {
                w.events.iter_mut().find(|x| x.id == e.id).ok_or_else(missing)?.over_at = starts_at - 1;
                w.events.push(EventRow { id: Id::new(), over_at: i64::MAX / 2, ..e.clone() });
            }
        }
        Ok(e)
    });
    r.method(async |cx: Cx<Engage>, q: DeleteEvent| {
        let mut w = open(&cx)?;
        match q.which {
            Which::All => w.events.retain(|e| e.id != q.id),
            Which::OnlyThis { starts_at } => w.events.iter_mut().filter(|e| e.id == q.id).for_each(|e| e.skipped.0.push(starts_at)),
            Which::FromHere { starts_at } => w.events.iter_mut().filter(|e| e.id == q.id).for_each(|e| e.over_at = starts_at - 1),
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: AnswerInvite| {
        let mut w = open(&cx)?;
        let mine: Vec<String> = w.accounts.iter().map(|a| a.address.clone()).collect();
        let e = w.events.iter_mut().find(|e| e.id == q.id).ok_or_else(missing)?;
        e.guests.0.iter_mut().filter(|g| mine.contains(&g.person.address)).for_each(|g| g.answer = q.answer.clone());
        Ok(())
    });
}

fn people(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, q: ListContacts| {
        let w = open(&cx)?;
        let text = q.text.unwrap_or_default().to_lowercase();
        let mut all: Vec<Contact> = w.contacts.iter().filter(|c| sample::contact_text(c).to_lowercase().contains(&text)).cloned().collect();
        all.retain(|c| !q.starred_only || c.contact.starred);
        all.retain(|c| q.group.is_none_or(|g| c.groups.contains(&g)));
        all.sort_by_key(|c| c.contact.name.to_lowercase());
        let (contacts, next) = page(all, |c| c.contact.id, q.after, q.count);
        Ok(ContactPage { contacts, next })
    });
    r.method(async |cx: Cx<Engage>, q: GetContact| open(&cx)?.contacts.iter().find(|c| c.contact.id == q.id).cloned().ok_or_else(missing));
    r.method(async |cx: Cx<Engage>, q: SaveContact| {
        let row = q.contact.contact.clone();
        {
            let mut w = open(&cx)?;
            if row.name.trim().is_empty() {
                return Err(invalid("The name is missing."));
            }
            put(&mut w.contacts, q.contact, |c| c.contact.id);
        }
        // For its photo.
        match cx.db().get::<ContactRow>(row.id).await? {
            Some(_) => cx.db().edit::<ContactRow>(row.id, move |r| *r = row).await.map(|_| ()),
            None => cx.db().insert(&row).await,
        }
    });
    r.method(async |cx: Cx<Engage>, q: DeleteContact| {
        open(&cx)?.contacts.retain(|c| c.contact.id != q.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: MergeContacts| {
        let mut w = open(&cx)?;
        let (into, rest) = q.ids.split_first().ok_or_else(|| invalid("Choose two."))?;
        let more: Vec<ContactValueRow> = w.contacts.iter().filter(|c| rest.contains(&c.contact.id)).flat_map(|c| c.values.clone()).collect();
        w.contacts.retain(|c| !rest.contains(&c.contact.id));
        let c = w.contacts.iter_mut().find(|c| c.contact.id == *into).ok_or_else(missing)?;
        c.values.extend(more.into_iter().map(|v| ContactValueRow { contact_id: *into, ..v }));
        Ok(c.clone())
    });
    r.method(async |cx: Cx<Engage>, q: SaveGroup| {
        put(&mut open(&cx)?.groups, q.group, |g| g.id);
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteGroup| {
        open(&cx)?.groups.retain(|g| g.id != q.id);
        Ok(())
    });
}

fn sms(r: &mut Registrar<Engage>) {
    r.method(async |cx: Cx<Engage>, q: GetSms| open(&cx)?.sms.iter().find(|s| s.id == q.id).cloned().ok_or_else(missing));
    r.method(async |cx: Cx<Engage>, q: GetSmsThread| {
        let w = open(&cx)?;
        let thread = w.sms_threads.iter().find(|t| t.id == q.id).cloned().ok_or_else(missing)?;
        Ok(SmsThreadDetails { thread, labels: vec![] })
    });
    r.method(async |cx: Cx<Engage>, q: ListSmsThreads| {
        let w = open(&cx)?;
        let mut all = w.sms_threads.clone();
        all.retain(|t| if q.view == "codes" { w.sms.iter().any(|s| s.thread_id == t.id && s.code.is_some()) } else { t.place == q.view });
        all.retain(|t| q.lines.is_empty() || q.lines.contains(&t.line_id));
        all.sort_by_key(|t| -t.last_at);
        let (threads, next) = page(all, |t| t.id, q.after, q.count);
        let newest = |t: &SmsThreadRow| w.sms.iter().filter(|s| s.thread_id == t.id && s.code.is_some()).max_by_key(|s| s.at).cloned();
        let codes = if q.view == "codes" { threads.iter().filter_map(newest).collect() } else { vec![] };
        Ok(SmsThreadPage { threads, labels: vec![], codes, next })
    });
    r.method(async |cx: Cx<Engage>, q: ListSms| {
        let mms = open(&cx)?.mms.take();
        if let Some(sms) = mms {
            // The server looks into the database before it gives a link.
            let f = SmsFileRow { sms_id: sms.id, id: Id::new(), kind: "image/png".into(), size: 74, file: FileId::new() };
            cx.db().insert(&sms).await?;
            cx.db().insert(&f).await?;
            cx.files().save(&f, f.file, "image/png", sample::files().remove(0).1).await?;
            open(&cx)?.sms_files.push(f);
        }
        let w = open(&cx)?;
        let mut all: Vec<SmsRow> = w.sms.iter().filter(|s| s.thread_id == q.thread).cloned().collect();
        all.sort_by_key(|s| -s.at);
        let (messages, next) = page(all, |s| s.id, q.after, q.count);
        let files = w.sms_files.iter().filter(|f| messages.iter().any(|m| m.id == f.sms_id)).cloned().collect();
        Ok(SmsPage { messages, files, next })
    });
    r.method(async |cx: Cx<Engage>, q: SendSms| Ok(open(&cx)?.send_sms(q)));
    r.method(async |cx: Cx<Engage>, q: ChangeSmsThreads| {
        let mut w = open(&cx)?;
        for t in w.sms_threads.iter_mut().filter(|t| q.ids.contains(&t.id)) {
            t.place = q.place.clone().unwrap_or(t.place.clone());
            t.seen_at = q.read.map_or(t.seen_at, |r| if r { t.last_at } else { 0 });
            t.starred = q.starred.unwrap_or(t.starred);
            t.muted = q.muted.unwrap_or(t.muted);
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: DeleteSms| {
        let mut w = open(&cx)?;
        w.sms.retain(|s| s.id != q.id);
        let World { sms, sms_threads, .. } = &mut *w;
        for t in sms_threads {
            if let Some(last) = sms.iter().filter(|s| s.thread_id == t.id).max_by_key(|s| s.at) {
                (t.snippet, t.last_at) = (last.body.clone(), last.at);
            }
        }
        Ok(())
    });
    r.method(async |cx: Cx<Engage>, q: SaveLine| {
        put(&mut open(&cx)?.lines, q.line, |l| l.id);
        Ok(())
    });
}
