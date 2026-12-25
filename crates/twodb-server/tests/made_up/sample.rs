//! The sample data: a normal conversation, mails that attack, and a lot of others.
use super::*;
use std::collections::HashMap;

pub const DAY: i64 = 24 * HOUR;
pub const HOUR: i64 = 3_600_000;
/// A green square of 8 by 8.
pub const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPQ74rBihiGlgQABB1FQQlGk+oAAAAASUVORK5CYII=";

pub struct World {
    pub user: UserId,
    pub accounts: Vec<AccountRow>,
    pub space_of: HashMap<Id<AccountRow>, SpaceId>,
    pub identities: Vec<IdentityRow>,
    pub labels: Vec<LabelRow>,
    /// The newest first.
    pub threads: Vec<ThreadRow>,
    pub thread_labels: HashMap<Id<ThreadRow>, Vec<Id<LabelRow>>>,
    pub messages: Vec<MessageRow>,
    pub bodies: HashMap<Id<MessageRow>, String>,
    pub attachments: Vec<AttachmentRow>,
    pub drafts: Vec<DraftRow>,
    pub draft_files: Vec<DraftFileRow>,
    pub rules: Vec<RuleRow>,
    pub calendars: Vec<CalendarRow>,
    pub calendar_views: Vec<CalendarMemberRow>,
    pub events: Vec<EventRow>,
    pub contacts: Vec<Contact>,
    pub groups: Vec<ContactGroupRow>,
    pub lines: Vec<SmsLineRow>,
    pub sms_threads: Vec<SmsThreadRow>,
    pub sms: Vec<SmsRow>,
    pub preference: PreferenceRow,
    pub google: Option<String>,
    pub signing_in: Option<(Option<Id<AccountRow>>, SpaceId)>,
    pub fail_changes: bool,
    /// Nothing works.
    pub fail_all: bool,
    /// The next save of a draft fails, or all until it is switched off.
    pub fail_saves: bool,
    /// How long a change of conversations and the first save of a draft take, in milliseconds.
    pub slow: u64,
    pub slow_once: u64,
    pub changes: Vec<ChangeThreads>,
    /// The MMS with a picture, until it is in the database.
    pub mms: Option<SmsRow>,
    pub sms_files: Vec<SmsFileRow>,
    // What was asked, for the test.
    pub calls: u32,
    pub saves: u32,
    pub refreshed: u32,
    pub images: Vec<String>,
    pub unsubscribed: Vec<Id<MessageRow>>,
    pub senders: Vec<(String, Option<bool>, Option<bool>)>,
    pub rules_run: Vec<Id<RuleRow>>,
    pub saved_events: Vec<(Which, bool)>,
}

pub fn account(owner_id: UserId, address: &str, name: &str, color: &str) -> AccountRow {
    AccountRow {
        id: Id::new(), owner_id, provider: "imap".into(), address: address.into(), name: name.into(), color: color.into(), signature: String::new(), calendars: false,
        contacts: false, notify: "all".into(), state: "ready".into(), problem: None, calendars_problem: None, contacts_problem: None, access_until: None, imported: 0, to_import: 0, created_at: now(),
    }
}
pub fn calendar(owner_id: UserId, name: &str, color: &str) -> CalendarRow {
    CalendarRow {
        id: Id::new(), owner_id, account_id: None, name: name.into(), color: color.into(), time_zone: "Asia/Kolkata".into(), for_everybody: false, read_only: false,
        from_link: false, checked_at: None, problem: None,
    }
}
fn event(calendar_id: Id<CalendarRow>, title: &str, starts_at: i64, minutes: i64) -> EventRow {
    let ends_at = starts_at + minutes * 60_000;
    EventRow {
        id: Id::new(), calendar_id, uid: format!("{title}@example.com"), title: title.into(), description: String::new(), location: String::new(), link: None, all_day: false,
        starts_at, ends_at, time_zone: "Asia/Kolkata".into(), repeats: None, skipped: Json(vec![]), over_at: ends_at, series_id: None, instead_of: None,
        state: "confirmed".into(), busy: true, organizer: Json(None), guests: Json(vec![]), reminders: Json(None), edited_at: now(),
    }
}
fn person(name: &str, address: &str) -> Person {
    Person { name: name.into(), address: address.into() }
}
pub fn contact_text(c: &Contact) -> String {
    format!("{} {} {}", c.contact.name, c.contact.company, c.values.iter().map(|v| v.value.clone()).collect::<Vec<_>>().join(" "))
}
fn contact(owner_id: UserId, name: &str, company: &str, values: &[(&str, &str, &str)]) -> Contact {
    let id = Id::new();
    let (first, last) = name.split_once(' ').unwrap_or((name, ""));
    Contact {
        contact: ContactRow {
            id, owner_id, account_id: None, source: "twodb".into(), name: name.into(), first_name: first.into(), last_name: last.into(), company: company.into(), job: String::new(),
            notes: String::new(), birthday: None, photo: None, starred: false, edited_at: now(),
        },
        values: values
            .iter()
            .map(|(kind, label, value)| ContactValueRow { contact_id: id, id: Id::new(), kind: (*kind).into(), label: (*label).into(), value: (*value).into(), plain: value.to_lowercase() })
            .collect(),
        groups: vec![],
    }
}

/// Everything a cleaner could have missed. Nothing here may run, load something or leave the frame.
fn attack(trap: &str) -> String {
    format!(
        r##"<html><head><base href="{trap}/"><meta http-equiv="refresh" content="0;url={trap}/refresh"><link rel="stylesheet" href="{trap}/link.css">
<style>@import url("{trap}/import.css"); body{{background:url({trap}/css.png)}} .full{{position:fixed;inset:0;width:200vw;height:300vh;z-index:99999;background:url({trap}/fixed.png)}} html,body{{height:100vh!important}} @font-face{{font-family:x;src:url({trap}/font.woff2)}} p{{font-family:x}}</style>
<script>parent.hacked='head'; top.document.title='hacked'</script></head>
<body onload="parent.hacked='onload'" background="{trap}/background.png">
<p id="attack-start">Dear user, look at this.</p>
<script>parent.hacked='script'; fetch('{trap}/fetch')</script>
<img src="x" onerror="parent.hacked='onerror'"><img src="{trap}/src.png"><img srcset="{trap}/srcset.png 1x" alt="a"><img data-src="{trap}/data-src.png" alt="b"><img data-src="javascript:parent.hacked=1" alt="c">
<img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxzY3JpcHQ+cGFyZW50LmhhY2tlZD0xPC9zY3JpcHQ+PC9zdmc+" alt="d">
<svg onload="parent.hacked='svg'"><script>parent.hacked='svg script'</script><a xlink:href="javascript:parent.hacked='xlink'"><text y="20">svg link</text></a><image href="{trap}/svg.png"/><use href="{trap}/use.svg#x"/></svg>
<iframe src="{trap}/iframe"></iframe><iframe srcdoc="<script>parent.parent.hacked='srcdoc'</script>"></iframe><object data="{trap}/object"></object><embed src="{trap}/embed">
<video src="{trap}/video.mp4" poster="{trap}/poster.png" autoplay></video><audio src="{trap}/audio.mp3" autoplay></audio><input type="image" src="{trap}/input.png">
<form action="{trap}/form"><input name="password" autofocus onfocus="parent.hacked='focus'"><button>Sign in</button></form>
<a id="js-link" href="javascript:parent.hacked='link'">Click me</a> <a id="data-link" href="data:text/html,<script>opener.hacked=1</script>">Or me</a>
<a id="top-link" target="_top" href="{trap}/top">Leave</a> <a id="self-link" target="_self" href="{trap}/landing?from=self">https://bank.example.com</a>
<details open ontoggle="parent.hacked='toggle'"><summary>More</summary>text</details><marquee onstart="parent.hacked='marquee'">x</marquee>
<div style="background-image:url({trap}/inline.png);position:fixed;top:0;left:0;width:9999px;height:9999px;opacity:0.01">over everything</div><div class="full">.</div>
<template><script>parent.hacked='template'</script></template><noscript><img src="{trap}/noscript.png"></noscript>
<table background="{trap}/table.png"><tr><td style="width:1200px">A very wide table that does not fit</td></tr></table><p id="attack-end">The end.</p>
<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=parent.hacked='mxss'&gt;"></style></mglyph></table></mtext></math></body></html>"##
    )
}

/// The files of the sample mails.
pub fn files() -> Vec<(&'static str, Vec<u8>)> {
    vec![("photo.png", square()), ("logo.png", square()), ("report.pdf", pdf()), ("notes.zip", b"PK not really".to_vec()), ("original.eml", b"From: a\r\n\r\nHi".to_vec())]
}
fn square() -> Vec<u8> {
    let bits: String = PICTURE.bytes().filter(|b| *b != b'=').map(|b| format!("{:06b}", b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().position(|x| *x == b).unwrap())).collect();
    bits.as_bytes().chunks_exact(8).map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 2).unwrap()).collect()
}
/// One page that says "Hello PDF", and tries to run a script.
fn pdf() -> Vec<u8> {
    let text = "BT /F1 24 Tf 40 100 Td (Hello PDF) Tj ET";
    let parts = [
        "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert('hacked')) >> >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".into(),
        format!("<< /Length {} >>\nstream\n{text}\nendstream", text.len()),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into(),
    ];
    let (mut out, mut at) = (String::from("%PDF-1.4\n"), vec![]);
    for (i, p) in parts.iter().enumerate() {
        at.push(out.len());
        out += &format!("{} 0 obj\n{p}\nendobj\n", i + 1);
    }
    let start = out.len();
    out += &format!("xref\n0 {}\n0000000000 65535 f \n", parts.len() + 1);
    at.iter().for_each(|a| out += &format!("{a:010} 00000 n \n"));
    out += &format!("trailer << /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF", parts.len() + 1);
    out.into_bytes()
}

impl World {
    pub fn new(user: UserId, space: SpaceId) -> World {
        let work = AccountRow { signature: "<p>Root, <b>TwoDB</b></p>".into(), ..account(user, "me@work.example", "Work", "#4f63ad") };
        let home = AccountRow {
            provider: "gmail".into(), access_until: Some(now() + 5 * HOUR), state: "importing".into(), imported: 12_000, to_import: 48_000, calendars: true,
            ..account(user, "me@home.example", "Home", "#b4791f")
        };
        let label = |name: &str, color: &str, position, inside| LabelRow { id: Id::new(), owner_id: user, name: name.into(), color: color.into(), inside, position };
        let projects = label("Projects", "#3f8a5c", 1.0, None);
        let labels = vec![label("Launch", "#7d56b5", 1.0, Some(projects.id)), projects, label("Invoices", "#c4603a", 2.0, None)];
        let mine = calendar(user, "Personal", "#4f63ad");
        let team = CalendarRow { account_id: Some(home.id), ..calendar(user, "Home (Google)", "#b4791f") };
        let holidays = CalendarRow { read_only: true, from_link: true, checked_at: Some(now()), problem: Some("The link gives an error since yesterday.".into()), ..calendar(user, "Holidays", "#71717a") };
        let view = |c: &CalendarRow| CalendarMemberRow { calendar_id: c.id, user_id: user, color: None, shown: true, reminders: Json(vec![10]) };
        let line = |sim: &str, number: &str, color: &str, seen_at| SmsLineRow {
            id: Id::new(), owner_id: user, device: "phone-1".into(), phone: "Pixel".into(), sim: sim.into(), number: number.into(), color: color.into(), seen_at,
        };
        let asha = contact(user, "Asha Rao", "Rao & Co", &[("email", "Work", "asha@example.com"), ("phone", "Mobile", "+919876543210"), ("web", "", "https://rao.example.com")]);
        let mut contacts = vec![asha.clone(), contact(user, "A. Rao", "", &[("email", "Home", "asha.home@example.com")]), contact(user, "Bruno Silva", "Silva Ltd", &[("email", "Work", "bruno@example.com")])];
        contacts.extend((0..300).map(|n| contact(user, &format!("Person {n:03}"), "", &[("email", "", &format!("person{n}@example.com"))])));
        let mut w = World {
            user,
            space_of: [(work.id, space), (home.id, space)].into(),
            identities: vec![IdentityRow { account_id: work.id, id: Id::new(), address: "sales@work.example".into(), name: "Sales".into(), signature: Some("<p>The sales team</p>".into()) }],
            labels,
            threads: vec![],
            thread_labels: HashMap::new(),
            messages: vec![],
            bodies: HashMap::new(),
            attachments: vec![],
            drafts: vec![],
            draft_files: vec![],
            rules: vec![],
            calendar_views: vec![view(&mine), view(&team), view(&holidays)],
            events: vec![],
            contacts,
            groups: vec![ContactGroupRow { id: Id::new(), owner_id: user, name: "Family".into() }],
            lines: vec![line("SIM 1", "+911111111111", "#4f63ad", now()), line("SIM 2", "+912222222222", "#c4603a", now() - 3 * HOUR)],
            sms_threads: vec![],
            sms: vec![],
            preference: PreferenceRow {
                id: Id::new(), owner_id: user, default_account: Some(work.id), default_calendar: Some(mine.id), undo_seconds: 5, time_zone: "Asia/Kolkata".into(),
                week_starts: "monday".into(), swipe_left: "archive".into(), swipe_right: "read".into(),
            },
            google: None,
            signing_in: None,
            fail_changes: false,
            fail_all: false,
            fail_saves: false,
            slow: 0,
            slow_once: 0,
            changes: vec![],
            mms: None,
            sms_files: vec![],
            calls: 0,
            saves: 0,
            refreshed: 0,
            images: vec![],
            unsubscribed: vec![],
            senders: vec![],
            rules_run: vec![],
            saved_events: vec![],
            accounts: vec![work, home],
            calendars: vec![mine, team, holidays],
        };
        w.fill();
        w
    }

    /// One conversation. `texts` are HTML, the oldest first; every second one is from the user.
    fn talk(&mut self, account: usize, from: Person, subject: &str, minutes_ago: i64, unread: bool, texts: Vec<String>) -> Id<ThreadRow> {
        let (id, last_at, n) = (Id::new(), now() - minutes_ago * 60_000, texts.len() as i64);
        let a = self.accounts[account].clone();
        let me = person("Root", &a.address);
        for (i, html) in texts.into_iter().enumerate() {
            let out = i % 2 == 1;
            let (sender, to) = if out { (me.clone(), from.clone()) } else { (from.clone(), me.clone()) };
            let m = MessageRow {
                id: Id::new(), owner_id: self.user, account_id: a.id, thread_id: id, direction: if out { "out" } else { "in" }.into(), header_id: format!("<{i}.{id}@example.com>"),
                sender: Json(sender), recipients: Json(vec![to]), cc: Json(vec![]), bcc: Json(vec![]), reply_to: Json(vec![]), subject: subject.into(), snippet: format!("{subject} {i}"),
                at: last_at - (n - 1 - i as i64) * HOUR, size: 2000, verified: "pass".into(), unsubscribe: None, invite: Json(None), original: None, trashed: false,
            };
            self.bodies.insert(m.id, html);
            self.messages.push(m);
        }
        self.threads.push(ThreadRow {
            id, owner_id: self.user, account_id: a.id, subject: subject.into(), snippet: format!("The start of “{subject}”"), people: Json(vec![from]), messages: n, has_files: false, has_sent: n > 1,
            last_at, last_in_at: if n % 2 == 0 { last_at - HOUR } else { last_at }, place: "inbox".into(), placed_for: 0, seen_at: if unread { 0 } else { last_at }, starred: false, muted: false, snoozed_until: None,
        });
        id
    }
    /// The last mail of a conversation.
    fn last(&mut self, thread: Id<ThreadRow>) -> &mut MessageRow {
        self.messages.iter_mut().rfind(|m| m.thread_id == thread).unwrap()
    }
    fn attach(&mut self, message_id: Id<MessageRow>, name: &str, kind: &str, size: i64, content_id: Option<&str>) {
        self.attachments.push(AttachmentRow { message_id, id: Id::new(), name: name.into(), kind: kind.into(), size, content_id: content_id.map(Into::into), file: None });
    }

    fn fill(&mut self) {
        let trap = TRAP.get().unwrap().clone();
        let quote = r#"<p>Yes, let us do that.</p><div class="gmail_quote"><div>On Monday, Root wrote:</div><blockquote type="cite"><p>Shall we meet about the quoted plan?</p></blockquote></div>"#;
        let asha = person("Asha Rao", "asha@example.com");
        let t = self.talk(0, asha.clone(), "Garden plan", 2, true, vec!["<p>Here is the first draft.</p>".into(), "<p>Shall we meet about the quoted plan?</p>".into(), format!("{quote}<p><img data-src=\"cid:logo\" alt=\"Logo\"></p>")]);
        let m = self.last(t).id;
        self.last(t).cc = Json(vec![person("Bruno Silva", "bruno@example.com")]);
        self.attach(m, "photo.png", "image/png", 74, None);
        self.attach(m, "report.pdf", "application/pdf", 900, None);
        self.attach(m, "notes.zip", "application/zip", 13, None);
        self.attach(m, "logo.png", "image/png", 74, Some("logo"));
        self.threads.last_mut().unwrap().has_files = true;
        let label = self.labels[0].id;
        self.thread_labels.insert(t, vec![label]);

        let news = self.talk(0, person("The Newsletter", "news@shop.example"), "Offers of the week", 10, true, vec![format!(
            "<table width=\"600\" align=\"center\"><tr><td><h1>Offers</h1><img data-src=\"{trap}/offer.png\" width=\"200\" height=\"80\" alt=\"Offer\"><img data-src=\"{trap}/pixel.gif\" width=\"1\" height=\"1\"><p>Buy <a id=\"offer-link\" href=\"{trap}/landing?from=link\">this</a>.</p></td></tr></table>")]);
        self.last(news).unsubscribe = Some("https://shop.example/bye".into());
        self.talk(0, person("Attacker", "bad@evil.example"), "Look at this <script>alert(1)</script>", 20, true, vec![attack(&trap)]);
        let bank = self.talk(0, person("Your bank", "service@bank.example"), "Your account is locked", 30, true, vec![format!("<p>Please confirm.</p><img data-src=\"{trap}/bank.png\">")]);
        self.last(bank).verified = "fail".into();

        let day = (now() + 19_800_000) / DAY * DAY - 19_800_000; // midnight in India
        let mine = self.calendars[0].id;
        let organizer = person("Bruno Silva", "bruno@example.com");
        let guests = vec![Guest { person: person("Root", "me@work.example"), answer: Answer::Waiting, optional: false }, Guest { person: asha.clone(), answer: Answer::Yes, optional: false }];
        let kickoff = EventRow { organizer: Json(Some(organizer.clone())), guests: Json(guests), location: "Room 4".into(), ..event(mine, "Kick-off", day + DAY + 10 * HOUR, 60) };
        let invite = self.talk(0, organizer, "Invitation: Kick-off", 40, false, vec!["<p>Please come.</p>".into()]);
        self.last(invite).invite = Json(Some(Invite { uid: kickoff.uid.clone(), cancelled: false, title: "Kick-off".into(), starts_at: kickoff.starts_at, event_id: Some(kickoff.id) }));
        self.events.push(kickoff);
        self.events.push(EventRow { repeats: Some("FREQ=DAILY".into()), over_at: i64::MAX / 2, ..event(mine, "Stand-up", day - 3 * DAY + 9 * HOUR, 30) });
        self.events.push(event(self.calendars[1].id, "Dentist", day + 9 * HOUR + HOUR / 4, 60));
        self.events.push(event(mine, "Night train", day + 22 * HOUR, 8 * 60));
        let utc = (now() + 19_800_000) / DAY * DAY;
        self.events.push(EventRow { all_day: true, time_zone: "UTC".into(), ends_at: utc + 3 * DAY, over_at: utc + 3 * DAY, ..event(self.calendars[2].id, "Festival", utc, 0) });

        let long = (0..26).map(|i| format!("<p>Message number {i} of a long talk.</p>")).collect();
        self.talk(1, person("Bruno Silva", "bruno@example.com"), "A long talk", 60, false, long);
        for n in 0..2500 {
            let from = person(&format!("Sender {n:04}"), &format!("sender{n}@example.com"));
            self.talk(n % 2, from, &format!("Subject number {n:04}"), 120 + n as i64 * 7, n % 5 == 0, vec![format!("<p>Text of {n}</p>")]);
        }
        let gone = self.talk(0, person("Old Spam", "spam@example.com"), "Win a car", 500, false, vec!["<p>Win</p>".into()]);
        self.threads.iter_mut().find(|t| t.id == gone).unwrap().place = "spam".into();
        self.sort();

        let (one, two) = (self.lines[0].id, self.lines[1].id);
        self.sms_in(one, "+919876543210", "Are you coming? See https://maps.example.com", 5, None);
        self.sms_in(two, "BANKIN", "Your code is 482913. Do not share it.", 3, Some("482913"));
        self.sms_in(one, "+4915199999999", "Look at this", 15, None);
        self.mms = self.sms.last().cloned();
        for n in 0..40 {
            self.sms_in(two, "+4915112345678", &format!("Old message {n}"), 9000 - n * 10, None);
        }
    }
    fn sort(&mut self) {
        self.threads.sort_by_key(|t| -t.last_at);
    }

    fn sms_thread(&mut self, line_id: Id<SmsLineRow>, numbers: &[String]) -> usize {
        if let Some(i) = self.sms_threads.iter().position(|t| t.line_id == line_id && t.numbers.0 == numbers) {
            return i;
        }
        self.sms_threads.push(SmsThreadRow {
            id: Id::new(), owner_id: self.user, line_id, numbers: Json(numbers.to_vec()), snippet: String::new(), last_at: 0, last_in_at: 0, place: "inbox".into(), placed_for: 0, seen_at: 0,
            starred: false, muted: false,
        });
        self.sms_threads.len() - 1
    }
    pub fn sms_in(&mut self, line: Id<SmsLineRow>, number: &str, body: &str, minutes_ago: i64, code: Option<&str>) {
        let (i, at) = (self.sms_thread(line, &[number.into()]), now() - minutes_ago * 60_000);
        let t = &mut self.sms_threads[i];
        (t.last_at, t.last_in_at, t.snippet) = (at, at, body.into());
        let row = SmsRow {
            id: Id::new(), owner_id: self.user, line_id: line, thread_id: t.id, direction: "in".into(), number: number.into(), body: body.into(), at, state: "received".into(), problem: None,
            code: code.map(Into::into),
        };
        self.sms.push(row);
    }
    pub fn send_sms(&mut self, q: SendSms) -> SmsRow {
        if let Some(s) = self.sms.iter().find(|s| s.id == q.id) {
            return s.clone();
        }
        let i = self.sms_thread(q.line, &q.numbers);
        let t = &mut self.sms_threads[i];
        (t.last_at, t.snippet) = (now(), q.body.clone());
        let row = SmsRow {
            id: q.id, owner_id: self.user, line_id: q.line, thread_id: t.id, direction: "out".into(), number: q.numbers[0].clone(), body: q.body, at: now(), state: "queued".into(), problem: None, code: None,
        };
        self.sms.push(row.clone());
        row
    }

    /// Names, subjects and texts as long as they get, some of them in one word.
    pub fn long_names(&mut self) {
        let long = |s: &mut String| *s = format!("{s} {}{}", "Donaudampfschifffahrtsgesellschaftskapitän".repeat(4), " and a lot more words after that".repeat(6));
        self.accounts.iter_mut().for_each(|a| (a.address = format!("{}{}", "very.long.address.".repeat(6), a.address), long(&mut a.name)).1);
        self.identities.iter_mut().for_each(|a| long(&mut a.name));
        self.labels.iter_mut().for_each(|l| long(&mut l.name));
        self.calendars.iter_mut().for_each(|c| long(&mut c.name));
        self.groups.iter_mut().for_each(|c| long(&mut c.name));
        self.rules.iter_mut().for_each(|r| long(&mut r.name));
        self.events.iter_mut().for_each(|e| (long(&mut e.title), long(&mut e.location), long(&mut e.description)).0);
        for t in &mut self.threads {
            (long(&mut t.subject), long(&mut t.snippet)).0;
            t.people.0.iter_mut().for_each(|p| long(&mut p.name));
        }
        for m in &mut self.messages {
            (long(&mut m.subject), long(&mut m.snippet), long(&mut m.sender.0.name)).0;
            m.recipients.0 = (0..60).map(|n| person(&format!("Recipient number {n}"), &format!("recipient{n}@example.com"))).collect();
        }
        self.attachments.iter_mut().for_each(|a| a.name = format!("{}{}", "a-very-long-file-name-".repeat(8), a.name));
        for c in &mut self.contacts {
            (long(&mut c.contact.name), long(&mut c.contact.company), long(&mut c.contact.job), long(&mut c.contact.notes)).0;
            c.values.iter_mut().for_each(|v| (v.value = format!("{}{}", "long".repeat(30), v.value), long(&mut v.label)).1);
        }
        self.sms.iter_mut().for_each(|s| long(&mut s.body));
        self.sms_threads.iter_mut().for_each(|s| long(&mut s.snippet));
        self.lines.iter_mut().for_each(|l| (long(&mut l.sim), long(&mut l.phone)).0);
        let all: Vec<_> = self.labels.iter().map(|l| l.id).collect();
        self.threads.iter().take(5).for_each(|t| drop(self.thread_labels.insert(t.id, all.clone())));
    }
    /// Somebody who has just begun.
    pub fn clear(&mut self) {
        let (user, space, preference) = (self.user, *self.space_of.values().next().unwrap(), self.preference.clone());
        *self = World {
            accounts: vec![], identities: vec![], labels: vec![], threads: vec![], messages: vec![], attachments: vec![], drafts: vec![], draft_files: vec![], rules: vec![], calendars: vec![], calendar_views: vec![], events: vec![],
            contacts: vec![], groups: vec![], lines: vec![], sms_threads: vec![], sms: vec![], google: None, preference: PreferenceRow { default_account: None, default_calendar: None, ..preference },
            ..World::new(user, space)
        };
    }

    /// A new mail.
    pub fn receive(&mut self, from: &str, subject: &str) {
        self.talk(0, person(from, "fresh@example.com"), subject, 0, true, vec!["<p>Just now.</p>".into()]);
        self.sort();
    }
    /// What the jobs would do.
    pub fn time_passes(&mut self) {
        for d in self.drafts.iter_mut().filter(|d| d.state == "queued" && d.send_at.is_some_and(|t| t <= now())) {
            d.state = if d.subject.contains("fail") { "failed" } else { "sent" }.into();
            d.problem = (d.state == "failed").then(|| "The provider refused it.".into());
        }
    }

    pub fn in_spaces(&self, account: Id<AccountRow>, spaces: &[SpaceId]) -> bool {
        self.space_of.get(&account).is_some_and(|s| spaces.contains(s))
    }
    pub fn unread(t: &ThreadRow) -> bool {
        t.last_in_at > t.seen_at
    }
    pub fn info(&self, t: &ThreadRow) -> ThreadInfo {
        ThreadInfo { thread: t.clone(), labels: self.thread_labels.get(&t.id).cloned().unwrap_or_default(), unread: Self::unread(t) }
    }
    pub fn shown(&self, t: &ThreadRow, q: &ListThreads, spaces: &[SpaceId]) -> bool {
        let snoozed = t.snoozed_until.is_some_and(|s| s > now());
        let view = match &*q.view {
            "inbox" => t.place == "inbox" && !snoozed,
            "snoozed" => snoozed,
            "starred" => t.starred,
            "sent" => t.has_sent,
            "all" => t.place != "spam" && t.place != "trash",
            place => t.place == place,
        };
        let label = q.label.is_none_or(|l| self.thread_labels.get(&t.id).is_some_and(|all| all.contains(&l)));
        view && label && (q.accounts.is_empty() || q.accounts.contains(&t.account_id)) && (!q.unread_only || Self::unread(t)) && self.in_spaces(t.account_id, spaces)
    }
    pub fn details(&self, id: Id<ThreadRow>, older_texts: bool) -> Option<ThreadDetails> {
        let t = self.threads.iter().find(|t| t.id == id)?;
        let messages: Vec<MessageRow> = self.messages.iter().filter(|m| m.thread_id == id).cloned().collect();
        let first = if older_texts { 0 } else { messages.len().saturating_sub(20) };
        let bodies = messages[first..].iter().map(|m| MessageBodyRow { id: m.id, owner_id: self.user, text: m.snippet.clone(), html: self.bodies.get(&m.id).cloned(), cut: false }).collect();
        let ids: Vec<_> = messages.iter().map(|m| m.id).collect();
        Some(ThreadDetails {
            info: self.info(t),
            attachments: self.attachments.iter().filter(|a| ids.contains(&a.message_id)).cloned().collect(),
            drafts: self.drafts.iter().filter(|d| d.state != "sent" && d.about.is_some_and(|a| ids.contains(&a))).cloned().collect(),
            messages,
            bodies,
        })
    }
    pub fn overview(&self, spaces: &[SpaceId]) -> Overview {
        let accounts: Vec<AccountRow> = self.accounts.iter().filter(|a| self.in_spaces(a.id, spaces)).cloned().collect();
        let count = |a: Id<AccountRow>| self.threads.iter().filter(|t| t.account_id == a && t.place == "inbox" && Self::unread(t)).count() as u32;
        let mut unread: Vec<Unread> = accounts.iter().map(|a| Unread { account: Some(a.id), line: None, count: count(a.id) }).collect();
        unread.extend(self.lines.iter().map(|l| Unread { account: None, line: Some(l.id), count: self.sms_threads.iter().filter(|t| t.line_id == l.id && t.last_in_at > t.seen_at).count() as u32 }));
        let server = |host: &str, port, security| MailServer { host: host.into(), port, security };
        let preset = |id: &str, label: &str, imap: &str, smtp: &str, hint: &str| ImapPreset { id: id.into(), label: label.into(), imap: server(imap, 993, Security::Tls), smtp: server(smtp, 587, Security::StartTls), hint: hint.into() };
        let presets = vec![
            preset("yahoo", "Yahoo", "imap.mail.yahoo.com", "smtp.mail.yahoo.com", "Yahoo needs an app password: Account security, Generate app password."),
            preset("fastmail", "Fastmail", "imap.fastmail.com", "smtp.fastmail.com", "Make an app password in the settings."),
        ];
        let mut providers = vec![ProviderInfo { id: "imap".into(), label: "Other mail server".into(), ready: true, presets }];
        if self.google.is_some() {
            providers.insert(0, ProviderInfo { id: "gmail".into(), label: "Gmail".into(), ready: true, presets: vec![] });
        }
        Overview {
            identities: self.identities.iter().filter(|i| accounts.iter().any(|a| a.id == i.account_id)).cloned().collect(),
            labels: self.labels.clone(), calendars: self.calendars.clone(), calendar_views: self.calendar_views.clone(), lines: self.lines.clone(), groups: self.groups.clone(),
            preference: Some(self.preference.clone()), unread, providers, accounts,
        }
    }
    /// Only "every day" is understood; anything else is there once.
    pub fn occurrences(&self, from: i64, until: i64) -> Vec<Occurrence> {
        let mut out = vec![];
        for e in &self.events {
            let (long, daily) = (e.ends_at - e.starts_at, e.repeats.as_deref().is_some_and(|r| r.contains("DAILY")));
            let mut at = e.starts_at;
            while at < until && at <= e.over_at.max(e.starts_at) {
                if at + long > from && !e.skipped.0.contains(&at) {
                    out.push(Occurrence { event: e.clone(), starts_at: at, ends_at: at + long });
                }
                if !daily {
                    break;
                }
                at += DAY;
            }
        }
        out.sort_by_key(|o| o.starts_at);
        out
    }
}
