use crate::*;

/// The same for a seed.
pub struct Dice(pub u64);
impl Dice {
    pub fn roll(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % n
    }
    fn pick(&mut self, d: &TestDevice<'_>, from: &str, column: &str) -> Option<String> {
        let all: usize = d.get(&format!("SELECT count(*) FROM cord__{from}")).parse().unwrap();
        if all == 0 { return None }
        Some(d.get(&format!("SELECT {column} FROM cord__{from} ORDER BY {column} LIMIT 1 OFFSET {}", self.roll(all))))
    }
}
const PEOPLE: [&str; 3] = ["asha", "ben", "cleo"];

/// Something that a person could do in an app. Gives the id of a message that was written.
fn edit(d: &TestDevice<'_>, dice: &mut Dice, who: &str, n: usize) -> Option<Id<MessageRow>> {
    let chat: Option<Id<ChatRow>> = dice.pick(d, "chat", "id").map(|c| c.parse().unwrap());
    let in_chat = |t: &str| format!("{t} WHERE chat_id = '{}'", chat.map_or("none".into(), |c| c.to_string()));
    let other = PEOPLE[dice.roll(3)];
    let me = user(who);
    // A fixed time long ago for each, so nothing is too fast.
    let at = now() - 40 * DAY + n as i64 * 5000;
    match (dice.roll(24), chat) {
        (0, _) | (1..=9, None) => {
            let c = ChatRow { id: Id::from_bytes(((n as u128 + 1) << 90 | me.to_bytes()[15] as u128).to_be_bytes()), ..group_row(who) };
            d.insert(&c, &[]);
            d.insert(&member_row(c.id, who, who, true), &[]);
            if other != who { d.insert(&member_row(c.id, other, who, false), &[]) }
        }
        (1, _) if other != who => {
            let c = direct_row(who, other, who);
            if d.get(&format!("SELECT count(*) FROM cord__chat WHERE id = '{}'", c.id)) == "0" {
                d.insert(&c, &[]);
                d.insert(&member_row(c.id, who, who, false), &[]);
                d.insert(&member_row(c.id, other, who, false), &[]);
            }
        }
        (2..=8, Some(c)) => {
            let mut m = MessageRow { sent_at: at, ..message(c, who, &format!("{who} {n} <@{}>", user(other))) };
            if dice.roll(3) == 0 {
                m.thread_id = dice.pick(d, &in_chat("message"), "id").map(|t| t.parse().unwrap());
                m.also_in_chat = m.thread_id.is_some() && dice.roll(2) == 0;
            }
            if dice.roll(4) == 0 { m.quote_id = dice.pick(d, &in_chat("message"), "id").map(|t| t.parse().unwrap()) }
            d.insert(&m, &[]);
            if dice.roll(4) == 0 { d.insert(&attachment(&m, "image/png", 3), &[]) }
            return Some(m.id);
        }
        (9..=11, Some(c)) => {
            if let Some(m) = dice.pick(d, &in_chat("message"), "id") {
                let e = ["👍", "🎉"][dice.roll(2)];
                d.run(&format!("INSERT OR IGNORE INTO cord__reaction(message_id, user_id, emoji, chat_id, at) VALUES('{m}', '{me}', '{e}', '{c}', {at})"));
            }
        }
        (12, _) => {
            if let Some(m) = dice.pick(d, "reaction", "message_id") { d.run(&format!("DELETE FROM cord__reaction WHERE message_id = '{m}' AND user_id = '{me}'")) }
        }
        (13, _) => {
            if let Some(m) = dice.pick(d, "message", "id") { d.run(&format!("UPDATE cord__message SET text = text || '!' WHERE id = '{m}'")) }
        }
        (14, _) => {
            if let Some(m) = dice.pick(d, "message", "id") { d.run(&format!("UPDATE cord__message SET text = '', deleted_at = 5 WHERE id = '{m}'")) }
        }
        (15, Some(c)) if d.get(&format!("SELECT count(*) FROM cord__member WHERE chat_id = '{c}' AND user_id = '{}'", user(other))) == "0" => d.insert(&member_row(c, other, who, false), &[]),
        (16, Some(c)) => d.run(&format!("DELETE FROM cord__member WHERE chat_id = '{c}' AND user_id = '{}'", user(other))),
        (17, Some(c)) => d.run(&format!("UPDATE cord__member SET admin = {} WHERE chat_id = '{c}' AND user_id = '{}'", dice.roll(2), user(other))),
        (18, Some(c)) => {
            let read = dice.roll(20);
            d.run(&format!("INSERT INTO cord__receipt(chat_id, user_id, delivered, read) VALUES('{c}', '{me}', {read}, {read}) ON CONFLICT DO UPDATE SET read = max(read, {read})"));
            d.run(&format!("INSERT INTO cord__my_chat(user_id, chat_id, read, mentions) VALUES('{me}', '{c}', {read}, 1) ON CONFLICT DO UPDATE SET read = max(read, {read})"));
        }
        (19, Some(c)) => {
            if let Some(m) = dice.pick(d, &in_chat("message"), "id") { d.run(&format!("INSERT OR IGNORE INTO cord__star(user_id, message_id, chat_id, at) VALUES('{me}', '{m}', '{c}', {at})")) }
        }
        (20, Some(c)) => {
            if let Some(m) = dice.pick(d, &in_chat("message"), "id") { d.run(&format!("INSERT OR IGNORE INTO cord__pin(chat_id, message_id, by, at) VALUES('{c}', '{m}', '{me}', {at})")) }
        }
        (21, Some(c)) => d.run(&format!("UPDATE cord__chat SET title = '{who} {n}' WHERE id = '{c}'")),
        (22, _) => d.run(&format!("UPDATE cord__person SET about = '{n}' WHERE id = '{me}'")),
        (23, Some(c)) => {
            if let Some(m) = dice.pick(d, &in_chat("message"), "id") {
                d.run(&format!("INSERT INTO cord__my_thread(user_id, message_id, chat_id, follows, read) VALUES('{me}', '{m}', '{c}', 1, 0) ON CONFLICT DO UPDATE SET follows = 1 - follows"));
            }
        }
        _ => {}
    }
    None
}

#[tokio::test]
async fn three_devices_end_the_same() {
    let rounds = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(12);
    let first: u64 = std::env::var("SEED").ok().and_then(|r| r.parse().ok()).unwrap_or(0);
    for seed in first..first + rounds {
        one_round(seed).await;
    }
}
async fn one_round(seed: u64) {
    let t = T::start().await;
    let mut dice = Dice(seed * 7919 + 1);
    // Two of them are of the same person.
    let who = ["asha", "asha", "ben"];
    let mut devices = vec![];
    for w in who { devices.push(t.phone(w).await); }
    let mut cleo = t.phone("cleo").await;
    let (mut n, mut written, mut said) = (0, vec![], BTreeSet::new());
    let mut note = |r: twodb_sdk_test::Report| said.extend(r.refused.into_iter().filter(|r| r.table == "cord__message").map(|r| r.id[0].clone()));
    for _ in 0..25 {
        for (i, w) in who.iter().enumerate() {
            for _ in 0..dice.roll(6) {
                n += 1;
                written.extend(edit(&devices[i], &mut dice, w, n));
            }
            if dice.roll(3) > 0 { note(devices[i].sync().await) }
        }
        n += 1;
        written.extend(edit(&cleo, &mut dice, "cleo", n));
        note(cleo.sync().await);
        // Somebody works on the website meanwhile.
        if let Some(c) = t.who("ben").call(Start {}).await.unwrap().chats.first().map(|c| c.chat.id) {
            match dice.roll(6) {
                0 => drop(t.who("ben").call(send(message(c, "ben", "web"))).await),
                1 => drop(t.who("ben").call(DeleteChat { chat: c }).await),
                2 => drop(t.who("ben").call(LeaveChat { chat: c }).await),
                _ => {}
            }
        }
        if dice.roll(4) == 0 { t.work().await; }
    }
    for _ in 0..2 {
        for d in &mut devices { note(d.sync().await) }
        note(cleo.sync().await);
        t.work().await;
    }
    for d in &mut devices { d.sync().await; }
    macro_rules! same {
        ($($row:ty),*) => {$(
            for (i, w) in who.iter().enumerate() {
                let fresh = t.phone(w).await;
                assert_eq!(devices[i].all::<$row>(), fresh.all::<$row>(), "seed {seed}, device {i}");
            }
        )*};
    }
    same!(PersonRow, ChatRow, MemberRow, MessageRow, ReactionRow, AttachmentRow, PinRow, ReceiptRow, MyChatRow, MyThreadRow, StarRow);
    assert!(devices.iter().all(|d| !d.has_unsent()), "seed {seed}");
    // Nothing is lost without a word: it is there, was refused, or went with a deleted group or with somebody who left it.
    let there: BTreeSet<_> = t.rows("SELECT id FROM cord__message").await.into_iter().collect();
    let gone = t.count("gone").await;
    for id in &written {
        let id = id.to_string();
        assert!(there.contains(&id) || said.contains(&id) || gone > 0, "seed {seed}: {id} was lost");
    }
    let wrong = async |what: &str, sql: &str| assert_eq!(t.rows(sql).await, Vec::<String>::new(), "seed {seed}: {what}");
    wrong("without a number", "SELECT id FROM cord__message WHERE number IS NULL").await;
    wrong("a number twice", "SELECT chat_id || number FROM cord__message GROUP BY chat_id, number HAVING count(*) > 1").await;
    wrong("a number is missing", "SELECT chat_id FROM cord__message GROUP BY chat_id HAVING max(number) <> count(*)").await;
    wrong("without a chat", "SELECT id FROM cord__message WHERE chat_id NOT IN (SELECT id FROM cord__chat)").await;
    wrong("a member without a chat", "SELECT chat_id FROM cord__member WHERE chat_id NOT IN (SELECT id FROM cord__chat)").await;
    wrong("a group without an admin", "SELECT c.id FROM cord__chat c WHERE kind = 'group' AND EXISTS(SELECT 1 FROM cord__member m WHERE m.chat_id = c.id) AND NOT EXISTS(SELECT 1 FROM cord__member m WHERE m.chat_id = c.id AND m.admin)").await;
    wrong("a direct chat without two", "SELECT chat_id FROM cord__member m JOIN cord__chat c ON c.id = m.chat_id WHERE c.kind = 'direct' GROUP BY chat_id HAVING count(*) <> 2").await;
    wrong("two levels", "SELECT m.id FROM cord__message m JOIN cord__message t ON t.id = m.thread_id WHERE t.thread_id IS NOT NULL OR t.chat_id <> m.chat_id").await;
    for table in ["reaction", "attachment", "star", "pin", "my_thread"] {
        wrong(table, &format!("SELECT r.message_id FROM cord__{table} r LEFT JOIN cord__message m ON m.id = r.message_id AND m.chat_id = r.chat_id WHERE m.id IS NULL")).await;
    }
    for table in ["reaction", "attachment", "star", "pin"] {
        wrong("on a deleted one", &format!("SELECT id FROM cord__message m WHERE deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM cord__{table} r WHERE r.message_id = m.id)")).await;
    }
    for table in ["star", "my_chat", "my_thread", "receipt"] {
        wrong(table, &format!("SELECT r.user_id FROM cord__{table} r WHERE NOT EXISTS(SELECT 1 FROM cord__member m WHERE m.chat_id = r.chat_id AND m.user_id = r.user_id)")).await;
    }
}
