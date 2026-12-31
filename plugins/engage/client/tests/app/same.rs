//! The same questions to the server and to a device that is up to date.
use crate::{common::*, made_up::world};
use engage_api::*;
use engage_core::provider::Place;
use serde_json::{Value as Json, json};
use twodb_contract::{Request, prelude::*};

const HOUR: i64 = 3_600_000;

/// The same for a seed.
pub struct Dice(pub u64);
impl Dice {
    pub fn roll(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % n
    }
    pub fn one<'a, T>(&mut self, all: &'a [T]) -> &'a T {
        &all[self.roll(all.len())]
    }
    /// Sometimes, one in so many.
    pub fn some<T>(&mut self, n: usize, f: impl FnOnce(&mut Self) -> T) -> Option<T> {
        if self.roll(n) == 0 { Some(f(self)) } else { None }
    }
    pub fn pick<T: Clone>(&mut self, all: &[T]) -> Option<T> {
        (!all.is_empty()).then(|| self.one(all).clone())
    }
}
pub const WORDS: [&str; 9] = ["rent", "Größe", "plants", "report", "café", "42", "water", "Rao", "घर"];
const PEOPLE: [&str; 5] = ["bob@else.example", "carla@else.example", "shop@big.example", "dan@me.example", "news@list.example"];
const NUMBERS: [&str; 5] = ["+919876500000", "98765 00001", "+4915112345678", "VK-BANK", "12345"];

pub type Call = (&'static str, Json);
pub fn call<M: Request>(m: M) -> Call {
    (M::NAME, serde_json::to_value(m).unwrap())
}

/// What is on a device, to name things.
pub struct Known {
    pub me: UserId,
    pub others: Vec<UserId>,
    pub accounts: Vec<AccountRow>,
    pub identities: Vec<IdentityRow>,
    pub threads: Vec<ThreadRow>,
    pub messages: Vec<MessageRow>,
    pub labels: Vec<LabelRow>,
    pub drafts: Vec<DraftRow>,
    pub draft_files: Vec<DraftFileRow>,
    pub rules: Vec<RuleRow>,
    pub calendars: Vec<CalendarRow>,
    pub events: Vec<EventRow>,
    pub contacts: Vec<ContactRow>,
    pub values: Vec<ContactValueRow>,
    pub groups: Vec<ContactGroupRow>,
    pub lines: Vec<SmsLineRow>,
    pub sms_threads: Vec<SmsThreadRow>,
    pub sms: Vec<SmsRow>,
    pub start: i64,
}
impl Known {
    pub fn of(d: &Device, people: &[User]) -> Known {
        let me = d.workspace().home().user;
        Known {
            me, others: people.iter().map(|p| p.id).filter(|p| *p != me).collect(), accounts: d.rows(), identities: d.rows(), threads: d.rows(), messages: d.rows(), labels: d.rows(),
            drafts: d.rows(), draft_files: d.rows(), rules: d.rows(), calendars: d.rows(), events: d.rows(), contacts: d.rows(), values: d.rows(), groups: d.rows(), lines: d.rows(), sms_threads: d.rows(), sms: d.rows(),
            start: now() - now().rem_euclid(DAY),
        }
    }
    fn at(&self, dice: &mut Dice) -> i64 {
        self.start + (dice.roll(60) as i64 - 20) * DAY + dice.roll(24) as i64 * HOUR
    }
    fn text(&self, dice: &mut Dice, n: &str) -> String {
        format!("{} {} {n}", dice.one(&WORDS), dice.one(&WORDS))
    }
    /// Times of a series, or of nothing.
    fn time_of(&self, dice: &mut Dice, e: &EventRow) -> i64 {
        let all = engage_core::rules::events::occurrences(std::slice::from_ref(&EventRow { skipped: Json_(vec![]), ..e.clone() }), e.starts_at - DAY, e.starts_at + 60 * DAY);
        if all.is_empty() || dice.roll(20) == 0 { e.starts_at + HOUR } else { dice.one(&all[..all.len().min(12)]).1 }
    }
    fn which(&self, dice: &mut Dice, e: &EventRow) -> Which {
        match dice.roll(5) {
            0 => Which::All,
            1 => Which::FromHere { starts_at: self.time_of(dice, e) },
            _ => Which::OnlyThis { starts_at: self.time_of(dice, e) },
        }
    }

    /// Something that adds things, so that there is something to change.
    pub fn plain(&self, dice: &mut Dice, n: &str) -> Call {
        let title = self.text(dice, n);
        let id = |kind: &str| format!("{kind}/{n}");
        match dice.roll(9) {
            0 => call(SaveLabel { label: LabelRow { id: Id::derived("random", &id("label")), position: dice.roll(9) as f64, ..label(self.me, &title) } }),
            1 if !self.calendars.is_empty() => {
                let c = dice.one(&self.calendars).id;
                let e = EventRow { id: Id::derived("random", &id("event")), uid: id("uid"), location: dice.one(&WORDS).to_string(), reminders: Json_(dice.some(2, |_| vec![10, 60])), ..event(c, &title, self.at(dice)) };
                call(SaveEvent { event: e, which: Which::All, tell_guests: false })
            }
            2 | 3 if !self.calendars.is_empty() => {
                let c = dice.one(&self.calendars).id;
                let rule = dice.one(&["FREQ=DAILY", "FREQ=WEEKLY", "FREQ=DAILY;INTERVAL=2;COUNT=20", "FREQ=WEEKLY;BYDAY=MO,TH"]).to_string();
                call(SaveEvent { event: EventRow { id: Id::derived("random", &id("series")), uid: id("uids"), repeats: Some(rule), ..event(c, &title, self.at(dice)) }, which: Which::All, tell_guests: false })
            }
            4 => {
                let c = ContactRow { id: Id::derived("random", &id("contact")), company: dice.one(&WORDS).to_string(), starred: dice.roll(3) == 0, ..contact(self.me, &title) };
                let values = [("email", *dice.one(&PEOPLE)), ("phone", *dice.one(&NUMBERS))].iter().map(|(k, v)| ContactValueRow { id: Id::derived("random", &format!("{n}/{k}")), ..value(c.id, k, v) }).collect();
                call(SaveContact { contact: Contact { groups: dice.pick(&self.groups).into_iter().map(|g| g.id).collect(), contact: c, values } })
            }
            5 => call(SaveGroup { group: ContactGroupRow { id: Id::derived("random", &id("group")), owner_id: self.me, name: title } }),
            6 if !self.lines.is_empty() => call(SendSms { id: Id::derived("random", &id("sms")), line: dice.one(&self.lines).id, numbers: vec![dice.one(&NUMBERS[..3]).to_string()], body: title }),
            7 => call(SaveCalendar { calendar: CalendarRow { id: Id::derived("random", &id("calendar")), for_everybody: dice.roll(4) == 0, ..calendar(self.me, &title) } }),
            _ if !self.accounts.is_empty() => {
                let about = dice.some(3, |d| d.pick(&self.messages)).flatten().filter(|m| m.owner_id == self.me);
                let d = DraftRow { id: Id::derived("random", &id("draft")), about: about.map(|m| m.id), ..draft(self.me, dice.one(&self.accounts).id, dice.clone_one(&PEOPLE), &title) };
                call(SaveDraft { draft: d, read_at: None })
            }
            _ => call(Start {}),
        }
    }
    /// Something that a person could do, in an app or on the web.
    pub fn edit(&self, dice: &mut Dice, n: &str) -> Call {
        let title = self.text(dice, n);
        let labels: Vec<_> = self.labels.iter().map(|l| l.id).collect();
        let done = match dice.roll(64) {
            0..=13 if !self.threads.is_empty() => {
                let ids: Vec<_> = (0..1 + dice.roll(3)).map(|_| dice.one(&self.threads).id).collect();
                Some(call(ChangeThreads {
                    ids,
                    place: dice.some(3, |d| d.one(&["inbox", "archive", "archive", "trash", "spam", "wrong"]).to_string()),
                    read: dice.some(3, |d| d.roll(2) == 0),
                    starred: dice.some(4, |d| d.roll(2) == 0),
                    muted: dice.some(9, |d| d.roll(2) == 0),
                    snooze: dice.some(6, |d| if d.roll(3) == 0 { Snooze::Never } else { Snooze::Until { at: now() + (d.roll(9) as i64 - 1) * DAY } }),
                    add_labels: dice.some(3, |d| d.pick(&labels)).flatten().into_iter().collect(),
                    remove_labels: dice.some(5, |d| d.pick(&labels)).flatten().into_iter().collect(),
                }))
            }
            14 | 15 => dice.pick(&self.messages).map(|m| call(TrashMessage { id: m.id, back: dice.roll(2) == 0 })),
            16..=18 => dice.pick(&self.labels).map(|l| call(SaveLabel { label: LabelRow { name: title, inside: dice.some(2, |d| d.pick(&labels)).flatten(), ..l } })),
            19 => dice.pick(&self.labels).map(|l| call(DeleteLabel { id: l.id })),
            20..=22 => dice.pick(&self.drafts).map(|d| {
                let identity_id = dice.some(2, |x| x.pick(&self.identities)).flatten().map(|i| i.id);
                call(SaveDraft { read_at: if dice.roll(12) == 0 { Some(5) } else { Some(d.edited_at) }, draft: DraftRow { subject: title, identity_id, cc: Json_(dice.some(4, |x| person(x.one(&PEOPLE))).into_iter().collect()), ..d } })
            }),
            23 => dice.pick(&self.drafts).map(|d| call(SendDraft { id: d.id, at: Some(now() + (1 + dice.roll(9) as i64) * DAY) })),
            24 => dice.pick(&self.drafts).map(|d| call(UndoSend { id: d.id })),
            25 => dice.pick(&self.drafts).map(|d| call(DeleteDraft { id: d.id })),
            26 => dice.pick(&self.drafts).map(|d| {
                let file = DraftFileRow { draft_id: d.id, id: Id::derived("random", &format!("file/{n}")), name: title, kind: "text/plain".into(), size: 5, content_id: None, file: None, copy_of: None };
                match dice.pick(&self.draft_files) {
                    Some(f) if dice.roll(2) == 0 => call(Attach { file: f, remove: true }),
                    _ => call(Attach { file, remove: false }),
                }
            }),
            27 | 28 => {
                let label = dice.pick(&labels).map(|label| Action::Label { label });
                let row = RuleRow {
                    id: Id::derived("random", &format!("rule/{n}")), owner_id: self.me, account_id: dice.pick(&self.accounts).map(|a| a.id), name: title, conditions: Json_(vec![Condition { field: Field::Subject, has: "x".into() }]),
                    actions: Json_(label.into_iter().chain([Action::Star]).collect()), active: false, position: dice.roll(5) as f64,
                };
                Some(call(SaveRule { rule: match dice.pick(&self.rules) { Some(old) if dice.roll(2) == 0 => RuleRow { id: old.id, ..row }, _ => row } }))
            }
            29 => dice.pick(&self.rules).map(|r| call(DeleteRule { id: r.id })),
            30 => Some(call(SaveSender { address: dice.one(&PEOPLE).to_string(), show_images: dice.some(2, |d| d.roll(2) == 0), blocked: dice.some(4, |d| d.roll(2) == 0) })),
            31 => dice.pick(&self.accounts).map(|a| call(SaveAccount { id: a.id, name: Some(title), color: None, signature: Some("<p>Bye</p>".into()), notify: dice.some(2, |d| d.one(&["all", "none", "wrong"]).to_string()), calendars: None, contacts: None })),
            32 => dice.pick(&self.accounts).map(|a| match dice.pick(&self.identities) {
                Some(i) if dice.roll(2) == 0 => call(DeleteIdentity { account: i.account_id, id: i.id }),
                _ => call(SaveIdentity { identity: IdentityRow { account_id: a.id, id: Id::derived("random", &format!("identity/{n}")), address: format!("me{}@me.example", dice.roll(99)), name: title, signature: None } }),
            }),
            33 => Some(call(SavePreference {
                preference: PreferenceRow {
                    default_account: dice.pick(&self.accounts).map(|a| a.id), default_calendar: dice.pick(&self.calendars).map(|c| c.id), time_zone: dice.one(&["Europe/Berlin", "Asia/Kolkata", "Nowhere"]).to_string(), ..preference(self.me)
                },
            })),
            34 | 35 => dice.pick(&self.calendars).map(|c| call(SaveCalendar { calendar: CalendarRow { name: title, for_everybody: dice.roll(5) == 0, ..c } })),
            36 => dice.pick(&self.calendars).filter(|_| self.calendars.len() > 1).map(|c| call(DeleteCalendar { id: c.id })),
            37 => dice.pick(&self.calendars).map(|c| call(ShareCalendar { id: c.id, everybody: dice.roll(3) == 0, with: if dice.roll(2) == 0 { self.others.clone() } else { vec![] } })),
            38 => dice.pick(&self.calendars).map(|c| call(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: self.me, color: dice.some(2, |_| "#445566".into()), shown: dice.roll(4) > 0, reminders: Json_(vec![dice.roll(90) as u32]) } })),
            39..=46 => dice.pick(&self.events).map(|e| {
                let which = self.which(dice, &e);
                let by = dice.roll(3) as i64 * HOUR;
                let mut new = EventRow { title, ..e.clone() };
                if let Which::OnlyThis { starts_at } | Which::FromHere { starts_at } = &which {
                    (new.starts_at, new.ends_at) = (*starts_at, starts_at + e.ends_at - e.starts_at);
                }
                (new.starts_at, new.ends_at) = (new.starts_at + by, new.ends_at + by);
                if dice.roll(5) == 0 { new.calendar_id = dice.one(&self.calendars).id }
                if dice.roll(7) == 0 { new.repeats = dice.some(2, |_| "FREQ=DAILY".into()) }
                if dice.roll(9) == 0 { new.state = "cancelled".into() }
                call(SaveEvent { event: new, which, tell_guests: false })
            }),
            47..=49 => dice.pick(&self.events).map(|e| call(DeleteEvent { id: e.id, which: self.which(dice, &e), tell_guests: dice.roll(5) == 0 })),
            50..=52 => dice.pick(&self.contacts).map(|c| {
                let mut values: Vec<_> = self.values.iter().filter(|v| v.contact_id == c.id).cloned().collect();
                if dice.roll(3) == 0 { values.pop(); }
                if dice.roll(3) == 0 { values.push(ContactValueRow { id: Id::derived("random", &format!("value/{n}")), ..value(c.id, "phone", dice.one(&NUMBERS)) }) }
                call(SaveContact { contact: Contact { contact: ContactRow { name: title, birthday: dice.some(3, |d| d.one(&["1990-05-31", "wrong"]).to_string()), ..c }, values, groups: dice.pick(&self.groups).into_iter().map(|g| g.id).collect() } })
            }),
            53 => dice.pick(&self.contacts).map(|c| call(DeleteContact { id: c.id })),
            54 => dice.pick(&self.groups).map(|g| if dice.roll(2) == 0 { call(DeleteGroup { id: g.id }) } else { call(SaveGroup { group: ContactGroupRow { name: title, ..g } }) }),
            55..=57 => dice.pick(&self.sms_threads).map(|t| {
                call(ChangeSmsThreads { add_labels: vec![], remove_labels: vec![], ids: vec![t.id], place: dice.some(2, |d| d.one(&["inbox", "archive", "trash", "spam"]).to_string()), read: dice.some(3, |d| d.roll(2) == 0), starred: dice.some(3, |d| d.roll(2) == 0), muted: dice.some(9, |d| d.roll(2) == 0) })
            }),
            58 | 59 => dice.pick(&self.sms).map(|s| call(DeleteSms { id: s.id })),
            60 => dice.pick(&self.lines).map(|l| call(SaveLine { line: SmsLineRow { phone: title, ..l } })),
            _ => None,
        };
        done.unwrap_or_else(|| self.plain(dice, n))
    }

    /// Any question.
    pub fn question(&self, dice: &mut Dice) -> Call {
        let count = *dice.one(&[1, 3, 7, 50, 200]);
        let word = |dice: &mut Dice| dice.one(&["rent", "gro", "plants rep", "café", "\"42\"", "घर", "rao", "nothing", "-water rent", "", "wat*"]).to_string();
        let labels: Vec<_> = self.labels.iter().map(|l| l.id).collect();
        match dice.roll(22) {
            0..=4 => call(ListThreads {
                view: dice.one(&["inbox", "archive", "spam", "trash", "snoozed", "starred", "sent", "all", "wrong"]).to_string(), accounts: dice.some(4, |d| d.pick(&self.accounts)).flatten().into_iter().map(|a| a.id).collect(),
                label: dice.some(3, |d| d.pick(&labels)).flatten(), unread_only: dice.roll(4) == 0, after: None, count,
            }),
            5 | 6 => call(GetThread { id: dice.pick(&self.threads).map_or(Id::new(), |t| t.id), older_texts: dice.roll(2) == 0 }),
            7..=10 => {
                let label = dice.pick(&self.labels).map_or("none".into(), |l| l.name);
                let extra = match dice.roll(14) {
                    0 => "from:bob".into(), 1 => "to:asha".into(), 2 => "subject:rent".into(), 3 => format!("label:\"{label}\""), 4 => "has:file".into(), 5 => "in:trash".into(), 6 => "in:all".into(), 7 => "in:sent".into(),
                    8 => "before:2025-10-09".into(), 9 => "after:2025-10-10".into(), 10 => "in:archive".into(), _ => String::new(),
                };
                let kinds = [vec!["mail"], vec!["mail", "events", "contacts", "sms"], vec!["contacts", "sms"], vec!["events"]];
                call(Search { text: format!("{} {extra}", word(dice)), kinds: dice.one(&kinds).iter().map(|k| k.to_string()).collect(), after: None, count })
            }
            11 => call(ListDrafts {}),
            12 => dice.one(&[call(ListRules {}), call(ListSenders {}), call(ListReminders { after: now() - DAY })]).clone(),
            13 => call(SuggestPeople { text: dice.one(&["b", "car", "s", "rent", "98", "", "dan@"]).to_string() }),
            14 | 15 => {
                let from = self.at(dice);
                call(ListEvents { from, until: from + *dice.one(&[DAY, 7 * DAY, 42 * DAY, 0, 500 * DAY]), calendars: dice.some(3, |d| d.pick(&self.calendars)).flatten().into_iter().map(|c| c.id).collect() })
            }
            16 => call(GetEvent { id: dice.pick(&self.events).map_or(Id::new(), |e| e.id) }),
            17 => call(ListContacts { text: dice.some(2, |d| d.one(&["rent", "+91", "98765", "bob@", "gr", ""]).to_string()), group: dice.some(3, |d| d.pick(&self.groups)).flatten().map(|g| g.id), starred_only: dice.roll(4) == 0, after: None, count }),
            18 => call(GetContact { id: dice.pick(&self.contacts).map_or(Id::new(), |c| c.id) }),
            19 => call(ListSmsThreads { label: None, view: dice.one(&["inbox", "archive", "spam", "trash", "codes", "wrong"]).to_string(), lines: vec![], after: None, count }),
            20 => call(ListSms { thread: dice.pick(&self.sms_threads).map_or(Id::new(), |t| t.id), after: None, count }),
            _ => call(Start {}),
        }
    }
}
impl Dice {
    fn clone_one(&mut self, all: &[&'static str]) -> &'static str {
        all[self.roll(all.len())]
    }
}

/// Two users, accounts with some mail, calendars, contacts, and a phone line with messages.
pub struct Scene {
    pub s: Running,
    pub people: Vec<User>,
    pub spaces: [SpaceId; 2],
    pub addresses: Vec<String>,
    pub mails: usize,
}
impl Scene {
    pub async fn new() -> Scene {
        let s = start().await;
        let ben = s.member("Ben Cho").await;
        let spaces = [s.space("Home").await, s.space("Work").await];
        let people = vec![s.asha.clone(), ben];
        let mut scene = Scene { s, people, spaces, addresses: vec![address("asha"), address("work"), address("ben")], mails: 0 };
        let mut dice = Dice(77);
        scene.mail(&mut dice, 24);
        for (i, (who, space)) in [(0, 0), (0, 1), (1, 0)].into_iter().enumerate() {
            let (who, address) = (&scene.people[who], &scene.addresses[i]);
            scene.s.account(who, scene.spaces[space], address).await;
        }
        for (i, who) in scene.people.iter().enumerate() {
            for (j, space) in scene.spaces.iter().enumerate().take(2 - i) {
                scene.s.web(who, &[*space], SaveCalendar { calendar: calendar(who.id, &format!("Calendar {i}{j}")) }).await.unwrap();
            }
            let l = line(who.id, "+919800000000");
            scene.s.web(who, &[spaces[0]], SaveLine { line: l.clone() }).await.unwrap();
        }
        scene
    }
    /// New mail at the providers, some of it as answers.
    pub fn mail(&mut self, dice: &mut Dice, count: usize) {
        for _ in 0..count {
            self.mails += 1;
            let (n, to) = (self.mails, dice.one(&self.addresses).clone());
            let from = dice.one(&PEOPLE);
            let subject = format!("{} {}", dice.one(&WORDS), dice.one(&WORDS));
            let answers = dice.some(2, |d| d.roll(n)).filter(|m| *m > 0).map(|m| format!("References: <{to}-{m}@test>\r\nIn-Reply-To: <{to}-{m}@test>\r\n")).unwrap_or_default();
            let id = format!("{to}-{n}");
            let bytes = if dice.roll(6) == 0 { with_file(&id, from, &to, &subject, "plan.pdf") } else { mail(&id, from, &to, &subject, &answers, &format!("Some text about {} {}", dice.one(&WORDS), dice.one(&WORDS))) };
            let place = *dice.one(&[Place::Inbox, Place::Inbox, Place::Inbox, Place::Inbox, Place::Sent, Place::Archive, Place::Spam]);
            world(&to, |w| w.put(place, 1_760_000_000_000 + n as i64 * 6 * HOUR, dice.roll(3) == 0, bytes));
        }
    }
    /// Messages that a phone brings.
    pub fn sms(&self, d: &Device, dice: &mut Dice, count: usize) {
        let Some(l) = dice.pick(&d.rows::<SmsLineRow>()) else { return };
        let all: Vec<_> = (0..count).map(|_| engage_client::PhoneSms {
            incoming: dice.roll(3) > 0, numbers: (0..1 + dice.roll(8) / 7).map(|_| dice.one(&NUMBERS[..4]).to_string()).collect(), at: now() - dice.roll(5000) as i64 * 60_000, failed: dice.roll(9) == 0, read: dice.roll(3) == 0,
            body: dice.one(&["Your code is 482913", "rent is due", "Hallo Größe", "", "see you at 5"]).to_string(),
        }).collect();
        d.take_sms(l.id, &all).unwrap();
    }
}

/// Without what depends on the moment.
fn comparable(v: &Json) -> Json {
    let mut v = v.clone();
    if let Some(o) = v.as_object_mut() {
        // An empty list in both, before the first question to the server.
        o.remove("providers");
        // An SMS conversation without a message: a device hides it, and the server clears it away after a while.
        if let Some(all) = o.get_mut("threads").and_then(Json::as_array_mut) {
            all.retain(|t| t.get("numbers").is_none() || t["last_at"] != 0);
        }
    }
    v
}
/// The order of values with the same place is for each side to choose.
fn sorted(v: &mut Json) {
    match v {
        Json::Array(all) => {
            all.iter_mut().for_each(sorted);
            all.sort_by_key(|x| x.to_string());
        }
        Json::Object(o) => o.values_mut().for_each(sorted),
        _ => {}
    }
}

async fn ask(scene: &Scene, d: &Device, who: &User, dice: &mut Dice, seed: u64) -> usize {
    let (method, mut params) = Known::of(d, &scene.people).question(dice);
    let spaces: Vec<SpaceId> = dice.some(3, |x| *x.one(&scene.spaces)).into_iter().collect();
    // Here none means all, but the server wants to hear which.
    let there = if spaces.is_empty() { scene.spaces.to_vec() } else { spaces.clone() };
    let mut found = 0;
    // All pages.
    for page in 0..40 {
        let (mine, theirs) = (d.call_json_in(method, params.clone(), &spaces).await, scene.s.web_json(who, &there, method, params.clone()).await);
        let show = format!("seed {seed}: {method} {params} in {spaces:?}, page {page}");
        let (a, b) = match (mine, theirs) {
            (Ok(a), Ok(b)) => (comparable(&a), comparable(&b)),
            (Err(a), Err(b)) => {
                assert_eq!((a.code, a.message), (b.code, b.message), "{show}");
                return found;
            }
            (a, b) => panic!("{show}: {a:?} here, {b:?} there"),
        };
        if a != b {
            let (mut x, mut y) = (a.clone(), b.clone());
            sorted(&mut x);
            sorted(&mut y);
            assert_eq!(x, y, "{show}");
            // Without an order that is promised, only the lists must be the same.
            assert!([Start::NAME, GetThread::NAME, GetContact::NAME, ListContacts::NAME, ListSms::NAME].contains(&method), "{show}: another order\n{a}\n{b}");
        }
        found += a.to_string().len() / 200;
        let next = a.get("next").and_then(|n| n.as_str());
        if params.get("after").is_none() || next.is_none() || method == Search::NAME && params["text"].as_str() == Some(" ") { break }
        params["after"] = json!(next);
    }
    found
}

async fn round(seed: u64) -> (usize, usize) {
    let mut scene = Scene::new().await;
    let mut dice = Dice(seed * 7919 + 3);
    let mut devices = vec![];
    for p in [0, 0, 1] { devices.push((Device::new(&scene.s, &scene.people[p]).await, scene.people[p].clone())) }
    let (mut asked, mut found) = (0, 0);
    for part in 0..5 {
        for (d, p) in &devices {
            d.sync().await;
            scene.sms(d, &mut dice, 6);
            for n in 0..4 {
                let (method, params) = Known::of(d, &scene.people).plain(&mut dice, &format!("{seed}/{part}/{n}/{}", asked));
                asked += 1;
                let _ = scene.s.web_json(p, &[scene.spaces[0]], method, params).await;
            }
        }
        for n in 0..60 {
            let i = dice.roll(devices.len());
            let (d, p) = &devices[i];
            let (method, params) = Known::of(d, &scene.people).edit(&mut dice, &format!("{seed}/{part}/{n}"));
            let space = [*dice.one(&scene.spaces)];
            if dice.roll(3) > 0 { let _ = d.call_json_in(method, params, &space).await; } else { let _ = scene.s.web_json(p, &space, method, params).await; }
            if dice.roll(5) == 0 { d.sync().await }
        }
        scene.mail(&mut dice, 4);
        for p in &scene.people { scene.s.fetch(p, scene.spaces[0]).await }
        for _ in 0..3 {
            for (d, _) in &devices { d.sync().await }
            scene.s.work().await;
        }
        for (d, _) in &devices { d.sync().await }
        // Some will be due for the server, too.
        for _ in 0..90 {
            let i = dice.roll(devices.len());
            asked += 1;
            found += ask(&scene, &devices[i].0, &devices[i].1, &mut dice, seed).await;
        }
    }
    (asked, found)
}

/// More rounds: `ROUNDS=100`, another start: `SEED=7`.
#[tokio::test(flavor = "multi_thread")]
async fn server_and_device_give_the_same_answers() {
    let (mut asked, mut found) = (0, 0);
    for seed in crate::offline::rounds(4) {
        let (a, f) = round(seed).await;
        (asked, found) = (asked + a, found + f);
    }
    println!("{asked} questions, {found} things found");
    assert!(found > asked, "too little was found");
}
