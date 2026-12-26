use super::*;
use engage_api as api;
use kinetic_core::times::read_time;
use twodb_contract::data;

#[data]
struct NewMail {
    /// Which of your accounts sends it.
    account: Id<api::AccountRow>,
    to: Vec<String>,
    subject: String,
    text: String,
    #[serde(default)]
    cc: Vec<String>,
    #[serde(default)]
    bcc: Vec<String>,
    /// The id of a mail that this one answers.
    #[serde(default)]
    answers: Option<Id<api::MessageRow>>,
}
#[data]
struct FindMail {
    /// Words, and from:asha, to:, subject:, label:, has:file, before:2026-01-31, after:, in:trash.
    text: String,
    /// 20 unless given, at most 100.
    #[serde(default)]
    count: Option<u32>,
}
#[data]
struct FoundMail {
    threads: Vec<api::ThreadInfo>,
}
#[data]
struct OneThread {
    thread: Id<api::ThreadRow>,
}
#[data]
struct SortThread {
    thread: Id<api::ThreadRow>,
    #[serde(default)]
    place: Option<String>,
    #[serde(default)]
    read: Option<bool>,
    #[serde(default)]
    starred: Option<bool>,
    #[serde(default)]
    add_labels: Vec<Id<api::LabelRow>>,
    #[serde(default)]
    remove_labels: Vec<Id<api::LabelRow>>,
}
#[data]
struct NewSms {
    line: Id<api::SmsLineRow>,
    /// Such as +919876543210.
    numbers: Vec<String>,
    text: String,
}
#[data]
struct FindEvents {
    /// Such as 2026-12-31T00:00:00+05:30.
    from: String,
    until: String,
    #[serde(default)]
    calendars: Vec<Id<api::CalendarRow>>,
}
#[data]
struct FoundEvents {
    events: Vec<api::Occurrence>,
}
#[data]
struct NewEvent {
    calendar: Id<api::CalendarRow>,
    title: String,
    /// Such as 2026-12-31T18:00:00+05:30.
    starts_at: String,
    ends_at: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    location: Option<String>,
    /// Mail addresses.
    #[serde(default)]
    guests: Vec<String>,
    /// Sends them a mail.
    #[serde(default)]
    tell_guests: bool,
}
#[data]
struct FindContacts {
    text: String,
    #[serde(default)]
    count: Option<u32>,
}
#[data]
struct Soon {
    event: api::EventRow,
    starts_at: i64,
}

fn people_of(all: Vec<String>) -> Result<Vec<api::Person>> {
    all.into_iter()
        .map(|a| {
            // `Asha <asha@example.com>` or only the address.
            let (name, address) = match a.trim().strip_suffix('>').and_then(|a| a.rsplit_once('<')) {
                Some((n, a)) => (n.trim().trim_matches('"').to_string(), a.trim().to_string()),
                None => (String::new(), a.trim().to_string()),
            };
            if address.contains('@') { Ok(api::Person { name, address }) } else { Err(error("invalid_params", format!("\"{address}\" is no mail address."))) }
        })
        .collect()
}
fn time(s: &str) -> Result<i64> {
    read_time(&s.into()).map_err(|e| error("invalid_params", e))
}
async fn accounts(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    Ok(cx.call(api::Start {}).await?.accounts.into_iter().map(|a| choice(a.id, a.address)).collect())
}
async fn labels(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    Ok(cx.call(api::Start {}).await?.labels.into_iter().map(|l| choice(l.id, l.name)).collect())
}
async fn lines(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    Ok(cx.call(api::Start {}).await?.lines.into_iter().map(|l| choice(l.id, format!("{} {}", l.sim, l.number))).collect())
}
async fn calendars(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    Ok(cx.call(api::Start {}).await?.calendars.into_iter().map(|c| choice(c.id, c.name)).collect())
}

pub fn actions() -> Vec<Action> {
    vec![
        action("engage.mail.send", "Send a mail", "From an account of whoever publishes the workflow", async |cx: Cx, i: NewMail, seed| {
            let mail = api::SendMail {
                id: Id::derived("kinetic.mail", &seed), account: i.account, recipients: people_of(i.to)?, cc: people_of(i.cc)?, bcc: people_of(i.bcc)?, subject: i.subject, text: Some(i.text), html: None,
                answers: i.answers, files: vec![],
            };
            Ok(cx.call(mail).await?)
        })
        .safe()
        .choices("account", accounts),
        action("engage.mail.find", "Find mail", "Conversations, the newest first", async |cx: Cx, i: FindMail, _| {
            let found = cx.call(api::Search { text: i.text, kinds: vec!["mail".into()], after: None, count: i.count.unwrap_or(20) }).await?;
            Ok(FoundMail { threads: found.threads })
        })
        .reads_only(),
        action("engage.thread.get", "Get a conversation", "With the text of all its mails", async |cx: Cx, i: OneThread, _| Ok(cx.call(api::GetThread { id: i.thread, older_texts: false }).await?)).reads_only(),
        action("engage.thread.change", "Sort a conversation", "Archive it, mark it as read, add labels", async |cx: Cx, i: SortThread, _| {
            let change = api::ChangeThreads { ids: vec![i.thread], place: i.place, read: i.read, starred: i.starred, muted: None, snooze: None, add_labels: i.add_labels, remove_labels: i.remove_labels };
            Ok(cx.call(change).await?)
        })
        .safe()
        .choices("place", fixed(&["inbox", "archive", "spam", "trash"]))
        .choices("add_labels", labels)
        .choices("remove_labels", labels),
        action("engage.sms.send", "Send an SMS", "Your phone sends it. If it is offline, it waits", async |cx: Cx, i: NewSms, seed| {
            Ok(cx.call(api::SendSms { id: Id::derived("kinetic.sms", &seed), line: i.line, numbers: i.numbers, body: i.text }).await?)
        })
        .safe()
        .choices("line", lines),
        action("engage.event.list", "Find appointments", "Between two times", async |cx: Cx, i: FindEvents, _| {
            Ok(FoundEvents { events: cx.call(api::ListEvents { from: time(&i.from)?, until: time(&i.until)?, calendars: i.calendars }).await? })
        })
        .reads_only()
        .choices("calendars", calendars),
        action("engage.event.save", "Create an appointment", "In one of your calendars", async |cx: Cx, i: NewEvent, seed| {
            let guests = people_of(i.guests)?.into_iter().map(|person| api::Guest { person, answer: api::Answer::Waiting, optional: false }).collect();
            let zone = cx.call(api::Start {}).await?.calendars.into_iter().find(|c| c.id == i.calendar).map(|c| c.time_zone).unwrap_or_else(|| "UTC".into());
            let event = api::EventRow {
                id: Id::derived("kinetic.event", &seed), calendar_id: i.calendar, uid: format!("{seed}@kinetic"), title: i.title, description: i.description.unwrap_or_default(),
                location: i.location.unwrap_or_default(), link: None, all_day: false, starts_at: time(&i.starts_at)?, ends_at: time(&i.ends_at)?, time_zone: zone, repeats: None, skipped: Json(vec![]),
                over_at: 0, series_id: None, instead_of: None, state: "confirmed".into(), busy: true, organizer: Json(None), guests: Json(guests), reminders: Json(None), edited_at: cx.now(),
            };
            Ok(cx.call(api::SaveEvent { event, which: api::Which::All, tell_guests: i.tell_guests }).await?)
        })
        .safe()
        .choices("calendar", calendars),
        action("engage.contact.list", "Find contacts", "By name, address or number", async |cx: Cx, i: FindContacts, _| {
            Ok(cx.call(api::ListContacts { text: Some(i.text), group: None, starred_only: false, after: None, count: i.count.unwrap_or(20) }).await?)
        })
        .reads_only(),
    ]
}

async fn mail(cx: Cx, id: Id<api::MessageRow>) -> Result<(api::Mail, Option<Vec<SpaceId>>)> {
    let mut m = cx.call(api::GetMail { id }).await?;
    // All of what starts a run has to be below 1 MB.
    if m.text.len() > 400_000 {
        m.text = crate::short(&m.text, 100_000);
    }
    let spaces = cx.row_spaces::<api::AccountRow>(&m.message.account_id).await?;
    Ok((m, Some(spaces)))
}
pub fn events() -> Vec<Happening> {
    vec![
        event("Mail received", "In an account of whoever publishes the workflow", async |cx: Cx, e: api::MailReceived| mail(cx, e.message).await),
        event("Mail sent", "From an account of whoever publishes the workflow", async |cx: Cx, e: api::MailSent| mail(cx, e.message).await),
        event("SMS received", "On a phone of whoever publishes the workflow", async |cx: Cx, e: api::SmsReceived| {
            let sms = cx.call(api::GetSms { id: e.sms }).await?;
            let spaces = cx.row_spaces::<api::SmsLineRow>(&sms.line_id).await?;
            Ok((sms, Some(spaces)))
        }),
        event("Appointment soon", "When its reminder comes", async |cx: Cx, e: api::EventSoon| {
            let event = cx.call(api::GetEvent { id: e.event }).await?;
            let spaces = cx.row_spaces::<api::CalendarRow>(&event.calendar_id).await?;
            Ok((Soon { event, starts_at: e.starts_at }, Some(spaces)))
        }),
        event("Mail account needs attention", "It cannot be reached, or you have to sign in again", async |cx: Cx, e: api::AccountFailed| {
            let account = cx.call(api::Start {}).await?.accounts.into_iter().find(|a| a.id == e.account).ok_or_else(crate::missing)?;
            let spaces = cx.row_spaces::<api::AccountRow>(&e.account).await?;
            Ok((account, Some(spaces)))
        }),
    ]
}

#[test]
fn addresses() {
    let all = people_of(vec!["asha@example.com".into(), " Ben Roy <ben@example.com> ".into()]).unwrap();
    assert_eq!((&*all[0].address, &*all[1].name, &*all[1].address), ("asha@example.com", "Ben Roy", "ben@example.com"));
    assert!(people_of(vec!["asha".into()]).is_err());
}
