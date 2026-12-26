//! The same questions to the server and to a device that is up to date.
use crate::common::*;
use serde_json::{Value as Json, json};
use tacktick_api::*;
use twodb_contract::{Request, prelude::*};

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
    fn few<T: Clone>(&mut self, n: usize, all: &[T]) -> Vec<T> {
        if self.roll(n) > 0 { return vec![] }
        (0..1 + self.roll(2)).map(|_| self.one(all).clone()).collect()
    }
    pub fn day(&mut self) -> String {
        let today = chrono::Utc::now().date_naive();
        (today + chrono::Duration::days(self.roll(50) as i64 - 25)).to_string()
    }
}
fn texts(all: &[&str]) -> Vec<String> {
    all.iter().map(|s| s.to_string()).collect()
}
const WORDS: [&str; 9] = ["rent", "Größe", "plants", "report", "café", "42", "water", "Rao", "घर"];

/// What a person could know, to name things.
pub struct Known {
    pub tickets: Vec<TicketRow>,
    pub names: Vec<String>,
    pub boards: Vec<BoardRow>,
    pub statuses: Vec<StatusRow>,
    pub labels: Vec<LabelRow>,
    pub types: Vec<TicketTypeRow>,
    pub fields: Vec<FieldRow>,
    pub options: Vec<FieldOptionRow>,
    pub habits: Vec<HabitRow>,
    pub comments: Vec<CommentRow>,
    pub items: Vec<ChecklistItemRow>,
    pub people: Vec<UserId>,
    pub me: UserId,
}
impl Known {
    pub fn of(d: &Device, people: &[Person]) -> Known {
        let (tickets, boards): (Vec<TicketRow>, Vec<BoardRow>) = (d.rows(), d.rows());
        let name = |t: &TicketRow| match boards.iter().find(|b| b.id == t.board_id) {
            Some(b) if t.number.is_some() => format!("{}-{}", b.prefix, t.number.unwrap()),
            _ => t.id.to_string(),
        };
        Known {
            names: tickets.iter().map(name).collect(), tickets, statuses: d.rows(), labels: d.rows(), types: d.rows(), fields: d.rows(), options: d.rows(), habits: d.rows(), comments: d.rows(),
            items: d.rows(), boards, people: people.iter().map(|p| p.id).collect(), me: d.workspace().home().user,
        }
    }
    fn ticket(&self, dice: &mut Dice) -> String {
        if self.names.is_empty() || dice.roll(40) == 0 { return dice.one(&["AA-9999", "nothing", "ZZ-1", ""]).to_string() }
        let i = dice.roll(self.names.len());
        match dice.roll(6) {
            0 => self.tickets[i].id.to_string(),
            1 => format!(" {} ", self.names[i].to_lowercase()),
            _ => self.names[i].clone(),
        }
    }
    fn board(&self, dice: &mut Dice) -> String {
        if self.boards.is_empty() || dice.roll(40) == 0 { return "QQ".into() }
        let b = dice.one(&self.boards);
        match dice.roll(4) { 0 => b.id.to_string(), 1 => b.prefix.to_lowercase(), _ => b.prefix.clone() }
    }
    fn person(&self, dice: &mut Dice) -> String {
        match dice.roll(6) { 0 => "me".into(), 1 => "asha".into(), 2 => "Ben".into(), 3 => dice.one(&["nobody", "Rao"]).to_string(), _ => dice.one(&self.people).to_string() }
    }
    fn values(&self, dice: &mut Dice, board: Option<Id<BoardRow>>) -> Values {
        let mine = |b: Id<BoardRow>| board.is_none_or(|x| x == b);
        let statuses: Vec<_> = self.statuses.iter().filter(|s| mine(s.board_id)).map(|s| s.name.clone()).collect();
        let types: Vec<_> = self.types.iter().filter(|s| mine(s.board_id)).map(|s| s.name.clone()).collect();
        let labels: Vec<_> = self.labels.iter().filter(|s| mine(s.board_id)).map(|s| s.id.to_string()).collect();
        let fields: Vec<_> = self.fields.iter().filter(|s| mine(s.board_id)).cloned().collect();
        let mut v = Values::default();
        if !statuses.is_empty() { v.status = dice.some(2, |d| d.one(&statuses).clone()) }
        if !types.is_empty() { v.ticket_type = dice.some(4, |d| d.one(&types).clone()) }
        if !labels.is_empty() {
            v.add_labels = dice.few(3, &labels);
            v.remove_labels = dice.few(6, &labels);
        }
        v.parent = dice.some(5, |d| self.ticket(d));
        v.assignee = dice.some(4, |d| self.person(d));
        v.priority = dice.some(4, |d| d.one(&["low", "high", " Urgent", "medium", "wrong"]).to_string());
        v.size = dice.some(5, |d| d.one(&["s", "XL", "m"]).to_string());
        v.points = dice.some(6, |d| d.roll(9) as f64 / 2.0);
        v.minutes = dice.some(8, |d| d.roll(500) as i64 - 5);
        v.due_on = dice.some(2, |d| d.day());
        v.due_time = dice.some(5, |d| format!("{:02}:30", d.roll(24)));
        v.starts_on = dice.some(5, |d| d.day());
        v.repeats = dice.some(6, |d| d.one(&["FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "x"]).to_string());
        v.repeats_from = dice.some(9, |d| d.one(&["done", "due"]).to_string());
        v.description = dice.some(4, |d| format!("{} about {} @{}", d.one(&WORDS), d.one(&WORDS), self.people[0]));
        if !fields.is_empty() && dice.roll(3) == 0 {
            let f = dice.one(&fields).clone();
            let options: Vec<_> = self.options.iter().filter(|o| o.field_id == f.id).collect();
            let value = match &*f.kind {
                "choice" if !options.is_empty() => FieldValue::Choice { option: dice.one(&options).id },
                "number" => FieldValue::Number { number: 1.5 },
                "checkbox" => FieldValue::Checkbox { on: dice.roll(2) == 0 },
                _ => FieldValue::Text { text: "some".into() },
            };
            v.fields.push(NamedValue { field: f.name, value });
        }
        v.clear = dice.few(5, &texts(&["parent", "labels", "due_on", "assignee", "ticket_type", "priority", "fields.Place", "wrong"]));
        v
    }

    /// Something that a person could do, in an app or on the web. `spaces` are for new boards and habits.
    pub fn edit(&self, dice: &mut Dice, n: &str) -> (&'static str, Json) {
        fn call<M: twodb_contract::Request>(m: M) -> (&'static str, Json) {
            (M::NAME, serde_json::to_value(m).unwrap())
        }
        let today = chrono::Utc::now().date_naive().to_string();
        let ticket = |dice: &mut Dice| (!self.tickets.is_empty()).then(|| dice.one(&self.tickets).clone());
        let title = format!("{} {} {n}", dice.one(&WORDS), dice.one(&WORDS));
        match dice.roll(48) {
            0..=6 if !self.boards.is_empty() => {
                let b = dice.one(&self.boards).clone();
                let items = dice.few(3, &texts(&["one", " two ", "three"]));
                return call(CreateTicket { id: Some(Id::derived("random", n)), board: b.prefix.clone(), title, values: self.values(dice, Some(b.id)), items });
            }
            7 | 8 => {
                let extra = dice.one(&["tomorrow !high #home", "every day", "today 17:30 #new", "@ben #Home", "", "/aa next mon"]);
                return call(QuickAdd { id: None, text: format!("{title} {extra}"), today, board: dice.some(2, |d| self.board(d)), plain: vec![] });
            }
            9..=16 => {
                let Some(t) = ticket(dice) else { return ("tacktick.start", json!({})) };
                let more = dice.some(6, |d| self.ticket(d));
                let title = dice.some(5, |_| title);
                let archived = dice.some(10, |d| d.roll(2) == 0);
                return call(ChangeTickets { tickets: [Some(t.id.to_string()), more].into_iter().flatten().collect(), title, values: self.values(dice, Some(t.board_id)), archived });
            }
            17..=19 => return call(PlaceTicket { ticket: self.ticket(dice), status: dice.some(3, |d| d.one(&["done", "Todo", "Doing"]).to_string()), behind: dice.some(2, |d| self.ticket(d)) }),
            20 => return call(DeleteTickets { tickets: vec![self.ticket(dice)] }),
            21..=23 => return call(LinkTickets { ticket: self.ticket(dice), kind: dice.one(&["blocks", "blocked_by", "relates", "duplicates", "likes"]).to_string(), other: self.ticket(dice), remove: dice.roll(4) == 0 }),
            24 => return call(WatchTicket { ticket: self.ticket(dice), on: dice.roll(2) == 0 }),
            25..=27 => return call(Comment { ticket: self.ticket(dice), id: None, text: format!("{title} @{}", dice.one(&self.people)), new_id: None }),
            28 if !self.comments.is_empty() => {
                let c = dice.one(&self.comments);
                return if dice.roll(2) == 0 { call(DeleteComment { ticket: c.ticket_id.to_string(), id: c.id }) } else { call(Comment { ticket: c.ticket_id.to_string(), id: Some(c.id), text: title, new_id: None }) };
            }
            29 | 30 => {
                if let Some(old) = dice.some(2, |d| (!self.items.is_empty()).then(|| d.one(&self.items).clone())).flatten() {
                    return call(SaveItem { item: ChecklistItemRow { done: !old.done, ..old }, remove: dice.roll(4) == 0 });
                }
                let Some(t) = ticket(dice) else { return ("tacktick.start", json!({})) };
                return call(SaveItem { item: ChecklistItemRow { ticket_id: t.id, id: Id::derived("item", n), text: title, done: false, place: String::new() }, remove: false });
            }
            31 => {
                let Some(t) = ticket(dice) else { return ("tacktick.start", json!({})) };
                return call(SaveUrl { url: TicketUrlRow { ticket_id: t.id, id: Id::derived("url", n), url: "https://example.com/x".into(), title }, remove: false });
            }
            32 => {
                let h = HabitRow { id: Id::derived("habit", n), schedule: Json_(dice.one(&[Schedule::Daily, Schedule::Weekdays { days: vec![1, 3, 5] }, Schedule::TimesAWeek { times: 2 }]).clone()), starts_on: dice.day(), ..habit(self.me, &title) };
                return call(SaveHabit { habit: h });
            }
            33..=36 if !self.habits.is_empty() => {
                let h = dice.one(&self.habits).clone();
                return match dice.roll(12) {
                    0 => call(DeleteHabit { id: h.id }),
                    1 => call(SaveHabit { habit: HabitRow { archived: !h.archived, ..h } }),
                    r => call(CheckHabit { id: h.id, day: dice.day(), undo: r == 2 }),
                };
            }
            37 => {
                let zone = dice.one(&["Asia/Kolkata", "America/New_York", "Pacific/Kiritimati", "UTC"]).to_string();
                let board = if self.boards.is_empty() { None } else { dice.some(2, |d| d.one(&self.boards).id) };
                return call(SavePreference { preference: PreferenceRow { default_board: board, time_zone: zone, week_starts: dice.one(&["monday", "sunday"]).to_string(), ..preference(self.me) } });
            }
            38 | 39 if !self.boards.is_empty() => {
                let b = dice.one(&self.boards).id;
                let place = String::new;
                let color = "#112233".to_string();
                let name = dice.one(&["Home", "Doing", "Place", "Later", "Big"]).to_string();
                let part = match dice.roll(5) {
                    0 => Part::Status { row: StatusRow { board_id: b, id: Id::derived("part", n), name, color, kind: dice.one(&tacktick_core::KINDS).to_string(), place: place() } },
                    1 => Part::Label { row: LabelRow { board_id: b, id: Id::derived("part", n), name, color } },
                    2 => Part::Type { row: TicketTypeRow { board_id: b, id: Id::derived("part", n), name, icon: "bug".into(), color, place: place() } },
                    3 => Part::Field { row: FieldRow { board_id: b, id: Id::derived("part", n), name, kind: dice.one(&["text", "choice", "choice", "number"]).to_string(), place: place() } },
                    _ => match self.fields.iter().find(|f| f.kind == "choice") {
                        Some(f) => Part::Option { row: FieldOptionRow { board_id: f.board_id, id: Id::derived("part", n), field_id: f.id, name, color, place: place() } },
                        None => return ("tacktick.start", json!({})),
                    },
                };
                return call(SavePart { part });
            }
            40 if !self.boards.is_empty() => {
                let kind = dice.one(&["status", "label", "type", "field", "option"]);
                let found = match *kind {
                    "status" => self.statuses.iter().map(|x| (x.board_id, x.id.to_string())).collect::<Vec<_>>(),
                    "label" => self.labels.iter().map(|x| (x.board_id, x.id.to_string())).collect(),
                    "type" => self.types.iter().map(|x| (x.board_id, x.id.to_string())).collect(),
                    "field" => self.fields.iter().map(|x| (x.board_id, x.id.to_string())).collect(),
                    _ => self.options.iter().map(|x| (x.board_id, x.id.to_string())).collect(),
                };
                if !found.is_empty() {
                    let (board, id) = dice.one(&found).clone();
                    return call(DeletePart { board, kind: kind.to_string(), id, instead: None });
                }
            }
            41 if !self.boards.is_empty() && dice.roll(3) == 0 => {
                let b = dice.one(&self.boards).clone();
                return match dice.roll(6) {
                    0 | 1 => call(SaveBoard { board: BoardRow { archived: !b.archived, ..b } }),
                    2 if self.boards.len() > 2 => call(DeleteBoard { id: b.id }),
                    _ => call(SaveBoard { board: BoardRow { name: title, points: !b.points, ..b } }),
                };
            }
            42 => return call(SeenNotices { ids: vec![] }),
            43 => return call(CreateBoard { name: title, prefix: dice.one(&["AA", "NEW", "WORK", "B2"]).to_string(), mode: dice.one(&["task", "todo"]).to_string() }),
            _ if !self.boards.is_empty() => return self.plain(dice, n),
            _ => {}
        }
        ("tacktick.start", json!({}))
    }
    /// A new ticket or habit without anything wrong.
    pub fn plain(&self, dice: &mut Dice, n: &str) -> (&'static str, Json) {
        if dice.roll(6) == 0 {
            return ("tacktick.habit.save", json!(SaveHabit { habit: HabitRow { id: Id::derived("plain habit", n), starts_on: dice.day(), ..habit(self.me, dice.one(&WORDS)) } }));
        }
        let open: Vec<_> = self.boards.iter().filter(|b| !b.archived).collect();
        if open.is_empty() { return ("tacktick.start", json!({})) }
        let b = *dice.one(&open);
        let statuses: Vec<_> = self.statuses.iter().filter(|s| s.board_id == b.id).map(|s| s.name.clone()).collect();
        let repeats = dice.some(6, |_| "FREQ=DAILY".to_string());
        let values = Values {
            status: if statuses.is_empty() { None } else { Some(dice.one(&statuses).clone()) },
            assignee: dice.some(2, |d| d.one(&self.people).to_string()),
            priority: dice.some(2, |d| d.one(&["low", "high", "urgent"]).to_string()),
            size: dice.some(3, |d| d.one(&["s", "l"]).to_string()),
            due_on: if repeats.is_some() || dice.roll(4) > 0 { Some(dice.day()) } else { None },
            description: dice.some(3, |d| d.one(&WORDS).to_string()),
            repeats,
            ..Default::default()
        };
        ("tacktick.ticket.create", json!(CreateTicket { id: Some(Id::derived("plain", n)), board: b.prefix.clone(), title: format!("{} {}", dice.one(&WORDS), dice.one(&WORDS)), values, items: vec![] }))
    }

    /// Any question, with any values, also wrong ones.
    fn question(&self, dice: &mut Dice) -> (&'static str, Json) {
        let count = *dice.one(&[0, 1, 2, 3, 7, 50, 900]);
        let day = |dice: &mut Dice| if dice.roll(30) == 0 { "2026-13-01".to_string() } else { dice.day() };
        match dice.roll(14) {
            0 => ("tacktick.start", json!({})),
            1..=6 => {
                let names = |all: Vec<String>| if all.is_empty() { texts(&["nothing"]) } else { all };
                let filter = Filter {
                    text: dice.some(4, |d| match d.roll(6) {
                        0 => format!("{} {}", d.one(&WORDS), d.one(&WORDS)),
                        1 => self.ticket(d),
                        2 => format!("{}*", d.one(&["re", "wa", "caf", "x"])),
                        3 => d.one(&["\"rent report\"", "  ", "!!", "groesse", "GRÖSSE", "cafe"]).to_string(),
                        _ => d.one(&WORDS).to_string(),
                    }),
                    status: dice.few(8, &names(self.statuses.iter().map(|s| s.name.clone()).collect())),
                    kinds: dice.few(7, &texts(&["todo", "doing", "done", "backlog", "todo", "done", "doing", "open"])),
                    assignee: dice.few(7, &{ let mut all = vec!["none".to_string(), "Ben".into(), "me".into()]; all.extend(self.people.iter().map(|p| p.to_string())); all }),
                    priority: dice.few(8, &texts(&["high", "None", "low", "Urgent", "high", "low", "none", "wrong"])),
                    sizes: dice.few(12, &texts(&["s", "XL", "none"])),
                    types: dice.few(14, &names(self.types.iter().map(|s| s.name.clone()).collect())),
                    labels: dice.few(12, &names(self.labels.iter().map(|s| s.name.clone()).collect())),
                    parent: dice.some(16, |d| self.ticket(d)),
                    due_first: dice.some(8, day),
                    due_last: dice.some(8, day),
                    archived: dice.roll(6) == 0,
                };
                let sort = dice.one(&["", "place", "due", "priority", "size", "created", "edited", "created", "edited", "priority", "due", "size", "place", "other"]);
                ("tacktick.ticket.list", json!(ListTickets { board: dice.some(2, |d| self.board(d)), filter, sort: sort.to_string(), after: dice.some(40, |_| "x".into()), count }))
            }
            7 | 8 => ("tacktick.ticket.smart", json!(SmartList { list: dice.one(&["today", "tomorrow", "week", "month", "open", "mine", "closed", "closed", "x"]).to_string(), today: day(dice), after: None, count })),
            9 => {
                let (a, b) = (day(dice), day(dice));
                ("tacktick.ticket.between", json!(TicketsBetween { board: dice.some(2, |d| self.board(d)), first: a.clone().min(b.clone()), last: if dice.roll(10) == 0 { a } else { b } }))
            }
            10 => ("tacktick.ticket.get", json!(GetTicket { ticket: self.ticket(dice) })),
            11 => ("tacktick.ticket.history", json!(TicketHistory { ticket: self.ticket(dice), after: None, count })),
            12 => ("tacktick.habit.list", json!(ListHabits { today: day(dice), days: *dice.one(&[0, 1, 7, 400]) })),
            _ => ("tacktick.notice.list", json!(ListNotices { unseen_only: dice.roll(2) == 0, after: None, count })),
        }
    }
}

/// Asks both, page by page. Gives how many rows there were, or that both said the same is wrong.
async fn ask(s: &Running, d: &Device, who: &Person, spaces: &[SpaceId], (method, mut params): (&str, Json), seed: u64) -> usize {
    let mut rows = 0;
    for page in 0..40 {
        let mut there = s.web_json(who, spaces, method, params.clone()).await;
        // Of older activity, a device knows nothing, and the page of a ticket does not ask for it.
        if let Some(all) = there.as_mut().ok().and_then(|t| t.get_mut("activity")).filter(|_| method == GetTicket::NAME) {
            all.as_array_mut().unwrap().retain(|a| a["at"].as_i64() > Some(now() - 89 * DAY));
        }
        let here = d.call_json_in(method, params.clone(), spaces).await;
        if there != here {
            let show = |r: &Result<Json>| match r { Ok(j) => serde_json::to_string_pretty(j).unwrap(), Err(e) => format!("{e:?}") };
            let (there, here) = (show(&there), show(&here));
            let first = there.lines().zip(here.lines()).position(|(a, b)| a != b).unwrap_or(0);
            let part = |t: &str| t.lines().skip(first.saturating_sub(12)).take(30).collect::<Vec<_>>().join("\n");
            panic!("seed {seed}, page {page}, {method} {params}\n--- server\n{}\n--- device\n{}", part(&there), part(&here));
        }
        let Ok(reply) = here else { return rows };
        rows += reply.get("tickets").or(reply.get("notices")).unwrap_or(&reply).as_array().map_or(1, Vec::len);
        match reply.get("next").and_then(Json::as_str) {
            Some(next) => params["after"] = json!(next),
            None => break,
        }
    }
    rows
}

async fn round(seed: u64) -> (usize, usize) {
    let s = start().await;
    let (ben, cleo) = (s.member("Ben Cho").await, s.member("Cleo").await);
    let (home, work) = (s.space("Home").await, s.space("Work").await);
    for (space, prefix) in [(home, "AA"), (work, "BB"), (home, "CC")] { s.board(space, prefix).await; }
    let people = [s.asha.clone(), ben, cleo];
    let mut devices = vec![];
    for p in [0, 0, 1] { devices.push((Device::new(&s, &people[p]).await, p)); }
    let mut dice = Dice(seed * 7919 + 3);
    let (mut asked, mut found, mut n) = (0, 0, 0);
    for _ in 0..6 {
        // Else there would soon be little that can be edited.
        for b in Known::of(&devices[0].0, &people).boards.into_iter().filter(|b| b.archived) {
            let _ = s.web(&s.asha, &[home], SaveBoard { board: BoardRow { archived: false, ..b } }).await;
        }
        for (d, _) in &devices { d.sync().await }
        for _ in 0..12 {
            n += 1;
            let (method, params) = Known::of(&devices[0].0, &people).plain(&mut dice, &format!("{seed}/{n}"));
            let _ = s.web_json(&people[dice.roll(2)], &[work], method, params).await;
        }
        for _ in 0..70 {
            n += 1;
            let i = dice.roll(devices.len());
            let (d, p) = &devices[i];
            // Only what is named the same everywhere can be edited on the web.
            let (method, params) = Known::of(d, &people).edit(&mut dice, &format!("{seed}/{n}"));
            let spaces = [*dice.one(&[home, work])];
            if dice.roll(3) == 0 {
                let _ = d.call_json_in(method, params, &spaces).await;
            } else {
                let _ = s.web_json(&people[*p], &spaces, method, params).await;
                if dice.roll(6) == 0 { d.sync().await }
            }
        }
        // Something from long ago, which is no longer on the devices.
        if dice.roll(2) == 0 {
            let (old, some) = (100 * DAY, format!("abs(unicode(substr(id, 20))) % 7 = {}", dice.roll(7)));
            s.sql(format!("UPDATE tacktick__ticket SET created_at = created_at - {old} WHERE {some} AND created_at > {}", now() - DAY)).await;
            s.sql(format!("UPDATE tacktick__activity SET at = at - {old} WHERE at > {} AND ticket_id IN (SELECT id FROM tacktick__ticket WHERE created_at < {})", now() - DAY, now() - DAY)).await;
        }
        if !Known::of(&devices[0].0, &people).tickets.is_empty() {
            let (t, b) = (Known::of(&devices[0].0, &people).ticket(&mut dice), dice.one(&["AA", "BB", "CC"]).to_string());
            let _ = devices[0].0.ticket_to_board(TicketToBoard { ticket: t, board: b }).await;
        }
        s.work().await;
        for (d, _) in &devices { d.sync().await }
        s.work().await;
        for (d, _) in &devices { d.sync().await }
        for (d, _) in &devices { for r in d.refused().unwrap() { println!("refused, seed {seed}: {r:?}"); d.dismiss_refused(r.id).unwrap() } }
        for (d, p) in &devices {
            let known = Known::of(d, &people);
            for _ in 0..60 {
                let spaces = match dice.roll(3) { 0 => vec![home], 1 => vec![work, home], _ => vec![work] };
                found += ask(&s, d, &people[*p], &spaces, known.question(&mut dice), seed).await;
                asked += 1;
            }
        }
    }
    (asked, found)
}

/// More rounds: `ROUNDS=100`.
#[tokio::test(flavor = "multi_thread")]
async fn the_same_answers() {
    let rounds = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(4);
    let first = std::env::var("SEED").ok().and_then(|r| r.parse().ok()).unwrap_or(0);
    let (mut asked, mut found) = (0, 0);
    for seed in first..first + rounds {
        let (a, f) = round(seed).await;
        (asked, found) = (asked + a, found + f);
    }
    println!("{asked} questions, {found} rows");
    assert!(found > asked, "nearly nothing was found");
}
