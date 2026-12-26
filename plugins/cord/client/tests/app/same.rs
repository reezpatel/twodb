//! The same questions to the server and to a device that is up to date.
use crate::common::*;
use cord_api::*;
use serde_json::Value as Json;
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
}
pub const WORDS: [&str; 8] = ["milk", "Bread", "höher", "https://a.example/x", "**bold** red", "meeting tomorrow", "ok", "red wine"];

/// What there is on a device, to choose from.
pub struct Known {
    pub me: UserId,
    pub people: Vec<UserId>,
    pub chats: Vec<ChatRow>,
    pub messages: Vec<MessageRow>,
}
pub fn call<M: Request>(m: M) -> (&'static str, Json) {
    (M::NAME, serde_json::to_value(m).unwrap())
}
impl Known {
    pub fn of(d: &Device, people: &[Person]) -> Known {
        let (mut chats, mut messages) = (d.rows::<ChatRow>(), d.rows::<MessageRow>());
        chats.sort_by_key(|c| c.id);
        messages.sort_by_key(|m| (m.number, m.id));
        Known { me: d.workspace().home().user, people: people.iter().map(|p| p.id).collect(), chats, messages }
    }
    fn chat(&self, dice: &mut Dice) -> Id<ChatRow> {
        if self.chats.is_empty() || dice.roll(40) == 0 { Id::new() } else { dice.one(&self.chats).id }
    }
    fn message(&self, dice: &mut Dice) -> Id<MessageRow> {
        if self.messages.is_empty() || dice.roll(40) == 0 { return Id::new() }
        // More often one of the last ones.
        let some = if dice.roll(3) == 0 { 0 } else { self.messages.len().saturating_sub(15) };
        dice.one(&self.messages[some..]).id
    }
    fn person(&self, dice: &mut Dice) -> UserId {
        *dice.one(&self.people)
    }
    pub fn text(&self, dice: &mut Dice, n: &str) -> String {
        let mention = match dice.roll(6) { 0 => format!(" <@{}>", self.person(dice)), 1 => " <@all>".into(), _ => String::new() };
        format!("{} {n}{mention}", dice.one(&WORDS))
    }
    pub fn message_to_send(&self, dice: &mut Dice, n: &str) -> SendMessage {
        let chat = self.chat(dice);
        let here: Vec<_> = self.messages.iter().filter(|m| m.chat_id == chat).collect();
        let mut r = write(self.me, chat, &self.text(dice, n));
        if !here.is_empty() {
            r.message.thread_id = dice.some(3, |d| { let m = d.one(&here); m.thread_id.unwrap_or(m.id) });
            r.message.also_in_chat = r.message.thread_id.is_some() && dice.roll(3) == 0;
            r.message.quote_id = dice.some(5, |d| d.one(&here).id);
        }
        r
    }
    /// Something that a person could do, in an app or on the web.
    pub fn edit(&self, dice: &mut Dice, n: &str) -> (&'static str, Json) {
        match dice.roll(32) {
            0 => call(CreateGroup { id: Id::new(), title: format!("Group {n}"), members: vec![self.person(dice), self.person(dice)] }),
            1 => call(OpenDirect { user: self.person(dice) }),
            2 if !self.chats.is_empty() => {
                let c = dice.one(&self.chats).clone();
                let who_writes = dice.one(&["all", "all", "admins", "nobody"]).to_string();
                call(SaveChat { chat: ChatRow { title: format!("Title {n}"), who_writes, ..c } })
            }
            3 => call(AddMembers { chat: self.chat(dice), users: vec![self.person(dice)] }),
            4 if dice.roll(3) == 0 => call(RemoveMember { chat: self.chat(dice), user: self.person(dice) }),
            5 => call(SetAdmin { chat: self.chat(dice), user: self.person(dice), admin: dice.roll(3) > 0 }),
            6 => {
                let mut m = mine(self.me, self.chat(dice));
                (m.pinned, m.archived, m.unread_mark, m.mentions) = (dice.roll(2) == 0, dice.roll(4) == 0, dice.roll(3) == 0, dice.roll(2) == 0);
                m.muted_until = dice.some(3, |_| 4_000_000_000_000);
                if let Some(at) = dice.some(6, |d| self.messages.get(d.roll(self.messages.len().max(1))).and_then(|m| m.number)).flatten() { m.cleared = at }
                call(SaveMine { mine: m })
            }
            7..=15 => call(self.message_to_send(dice, n)),
            16 | 17 => call(EditMessage { id: self.message(dice), text: self.text(dice, n) }),
            18 => call(DeleteMessage { id: self.message(dice) }),
            19..=21 => call(React { message: self.message(dice), emoji: dice.one(&["👍", "🎉", "❤️", "no"]).to_string(), on: dice.roll(4) > 0 }),
            22 | 23 => call(Star { message: self.message(dice), on: dice.roll(4) > 0 }),
            24 => call(Pin { message: self.message(dice), on: dice.roll(4) > 0 }),
            25 => call(Forward { key: n.into(), messages: vec![self.message(dice), self.message(dice)], to: vec![self.chat(dice)] }),
            26 | 27 => {
                let number = dice.roll(60) as i64;
                match self.messages.iter().find(|m| m.thread_id.is_some()).filter(|_| dice.roll(3) == 0) {
                    Some(m) => call(MarkRead { chat: m.chat_id, thread: m.thread_id, number }),
                    None => call(MarkRead { chat: self.chat(dice), thread: None, number }),
                }
            }
            28 | 29 => call(FollowThread { message: self.message(dice), on: dice.roll(3) > 0 }),
            30 => call(SavePerson { about: format!("about {n}"), picture: None }),
            _ => {
                let quiet = dice.some(3, |_| "22:00".to_string());
                call(SavePreference { preference: PreferenceRow { receipts: dice.roll(4) > 0, quiet_to: quiet.as_ref().map(|_| "07:00".into()), quiet_from: quiet, ..cord_core::people::standard(self.me) } })
            }
        }
    }
    fn question(&self, dice: &mut Dice) -> (&'static str, Json) {
        let count = *dice.one(&[0, 1, 3, 10, 200]);
        let number = |dice: &mut Dice| dice.some(3, |d| d.roll(60) as i64);
        match dice.roll(14) {
            0 => call(Start {}),
            1 => call(GetChat { id: self.chat(dice) }),
            2..=6 => {
                let chat = self.chat(dice);
                let m = self.messages.iter().filter(|m| m.chat_id == chat).collect::<Vec<_>>();
                let thread = if m.is_empty() { None } else { dice.some(3, |d| { let m = d.one(&m); m.thread_id.unwrap_or(m.id) }) };
                call(ListMessages { chat, thread, before: number(dice), after: number(dice), around: dice.some(4, |d| self.message(d)), count })
            }
            7 => call(ListMedia { chat: self.chat(dice), kind: dice.one(&["links", "pictures", "files", "all"]).to_string(), after: None, count }),
            8 => call(ListStarred { after: None, count }),
            9 | 10 => {
                let text = dice.one(&["milk", "hoher", "red wi*", "", "a.example", "nothing", "bread"]).to_string();
                call(Search { text, chat: dice.some(3, |d| self.chat(d)), sender: dice.some(3, |d| self.person(d)), after: None, count })
            }
            11 => call(ListThreads { unread: dice.roll(2) == 0, after: None, count }),
            12 => call(GetReceipts { message: self.message(dice) }),
            _ => call(ListCalls { missed: false, after: None, count }),
        }
    }
}

/// Rows of the same moment have no order of their own.
fn sorted(v: &mut Json) {
    match v {
        Json::Array(all) => {
            all.iter_mut().for_each(sorted);
            let rows = |c: &str| all.first().is_some_and(|r| r.get(c).is_some());
            if rows("joined_at") || rows("emoji") || rows("delivered") || rows("active") {
                all.sort_by_key(|r| r.to_string());
            }
        }
        Json::Object(all) => all.values_mut().for_each(sorted),
        _ => {}
    }
}
async fn ask(s: &Running, who: &Person, d: &Device, (method, params): (&str, Json), about: &str) -> Option<Json> {
    let clean = |r: Result<Json>| r.map(|mut v| { sorted(&mut v); v }).map_err(|e| (e.code.to_string(), e.message.to_string()));
    let (web, here) = (clean(s.web_json(who, method, params.clone()).await), clean(d.call_json(method, params.clone()).await));
    assert_eq!(web, here, "{about}: {method} {params}");
    web.ok()
}

async fn one(seed: u64) -> usize {
    let s = start().await;
    let people = s.people(&["Ben Cho", "Cleo Diaz"]).await;
    let devices = [Device::new(&s, &people[0]).await, Device::new(&s, &people[1]).await];
    let mut dice = Dice(seed * 7919 + 3);
    let mut good = 0;
    s.group(&people[0], &[&people[1], &people[2]]).await;
    s.group(&people[1], &[&people[0]]).await;
    for d in &devices { d.sync().await }
    for round in 0..4 {
        for n in 0..35 {
            let i = dice.roll(3);
            let known = Known::of(&devices[i.min(1)], &people);
            let mut e = known.edit(&mut dice, &format!("{seed}/{round}/{n}"));
            if i == 2 {
                // Cleo only uses the web.
                e.1 = serde_json::from_str(&e.1.to_string().replace(&known.me.to_string(), &people[2].id.to_string())).unwrap();
                let _ = s.web_json(&people[2], e.0, e.1).await;
            } else if dice.roll(2) == 0 {
                let _ = s.web_json(&people[i], e.0, e.1).await;
            } else {
                let _ = devices[i].call_json(e.0, e.1).await;
            }
            if dice.roll(4) == 0 { devices[dice.roll(2)].sync().await }
        }
        // Nobody writes 60 in a minute.
        s.sql("UPDATE cord__message SET sent_at = sent_at - 300000; UPDATE cord__reaction SET at = at - 300000;".into()).await;
        // What a device does by itself has to come to an end too.
        for _ in 0..6 {
            for d in &devices { d.sync().await }
            s.work().await;
            tokio::time::sleep(std::time::Duration::from_millis(60)).await;
        }
        for n in 0..60 {
            let i = dice.roll(2);
            let known = Known::of(&devices[i], &people);
            let mut q = known.question(&mut dice);
            // All pages of it.
            for _ in 0..4 {
                let Some(page) = ask(&s, &people[i], &devices[i], q.clone(), &format!("seed {seed}, round {round}, question {n}")).await else { break };
                good += 1;
                let next = page.get("next").filter(|n| n.is_string());
                let Some(next) = next.filter(|_| q.1.get("after").is_some_and(|a| !a.is_number()) && q.0 != "cord.message.list") else { break };
                q.1["after"] = next.clone();
            }
        }
    }
    good
}

/// More rounds: `ROUNDS=100`. Another start: `SEED=7`.
#[tokio::test(flavor = "multi_thread")]
async fn server_and_device_say_the_same() {
    let mut good = 0;
    let rounds = crate::offline::rounds(6);
    let n = rounds.end - rounds.start;
    for seed in rounds { good += one(seed).await }
    println!("{good} answers");
    assert!(good as u64 > n * 100, "most questions were wrong ones: {good}");

}
