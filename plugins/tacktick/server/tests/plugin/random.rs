use crate::*;

/// The same for a seed.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize % n
    }
    fn pick(&mut self, d: &TestDevice<'_>, table: &str, column: &str) -> String {
        let all: usize = d.get(&format!("SELECT count(*) FROM tacktick__{table}")).parse().unwrap();
        if all == 0 { return "nothing".into() }
        d.get(&format!("SELECT {column} FROM tacktick__{table} ORDER BY {column} LIMIT 1 OFFSET {}", self.roll(all)))
    }
}

/// Something that a person could do in an app.
fn edit(d: &TestDevice<'_>, dice: &mut Dice, who: &str, n: usize) {
    let t = dice.pick(d, "ticket", "id");
    let board = dice.pick(d, "board", "id");
    let status_of = |board: &str, n: usize| d.get(&format!("SELECT id FROM tacktick__status WHERE board_id = '{board}' ORDER BY id LIMIT 1 OFFSET {n}"));
    let set = |column: &str, value: &str| d.run(&format!("UPDATE tacktick__ticket SET {column} = {value} WHERE id = '{t}'"));
    match dice.roll(22) {
        0..=3 if board != "nothing" => {
            let status = status_of(&board, dice.roll(5));
            if status == "null" { return }
            let parent = if dice.roll(3) == 0 && t != "nothing" { Some(t.parse().unwrap()) } else { None };
            let repeats = (dice.roll(3) == 0).then(|| "FREQ=DAILY".to_string());
            let row = TicketRow {
                id: Id::derived("random", &format!("{who}{n}")), board_id: board.parse().unwrap(), number: None, title: format!("{who} {n}"), description: String::new(), status_id: status.parse().unwrap(),
                type_id: None, parent_id: parent, assignee_id: None, priority: None, points: None, minutes: None, size: None, starts_on: None, due_on: Some("2030-01-01".into()), due_time: None, repeats,
                repeats_from: "due".into(), place: format!("a{}", dice.roll(9)), archived: false, closed_at: None, created_by: user(who), created_at: now(), edited_at: now(),
            };
            d.insert(&row, &[]);
        }
        4..=8 => {
            let b = d.get(&format!("SELECT board_id FROM tacktick__ticket WHERE id = '{t}'"));
            let s = status_of(&b, dice.roll(5));
            if s != "null" { set("status_id", &format!("'{s}'")) }
        }
        9 => set("title", &format!("'{who} {n}'")),
        10 => set("place", &format!("'a{}'", dice.roll(62) % 10)),
        11 => {
            let p = dice.pick(d, "ticket", "id");
            set("parent_id", &format!("'{p}'"));
        }
        12 => set("assignee_id", &format!("'{}'", user(["asha", "bob", "nobody"][dice.roll(3)]))),
        13 => d.run(&format!("DELETE FROM tacktick__ticket WHERE id = '{t}'")),
        14 => d.run(&format!("DELETE FROM tacktick__status WHERE id = '{}'", dice.pick(d, "status", "id"))),
        15 | 16 if t != "nothing" => d.insert(&CommentRow { ticket_id: t.parse().unwrap(), id: Id::new(), author_id: user(who), automatic: false, text: format!("@{}", user("bob")), created_at: now(), edited_at: None }, &[]),
        17 | 18 if t != "nothing" => {
            let (other, kind) = (dice.pick(d, "ticket", "id"), ["blocks", "relates"][dice.roll(2)]);
            d.run(&format!("INSERT INTO tacktick__ticket_link(ticket_id, other_id, kind) SELECT '{t}', '{other}', '{kind}' WHERE NOT EXISTS(SELECT 1 FROM tacktick__ticket_link WHERE ticket_id = '{t}' AND other_id = '{other}' AND kind = '{kind}')"));
        }
        19 => set("number", "7"),
        20 if board != "nothing" && dice.roll(3) == 0 => d.run(&format!("UPDATE tacktick__board SET archived = 1 - archived WHERE id = '{board}'")),
        21 if board != "nothing" && dice.roll(8) == 0 => d.run(&format!("DELETE FROM tacktick__board WHERE id = '{board}'")),
        _ => {}
    }
}

#[tokio::test]
async fn three_devices_end_the_same() {
    let rounds = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(12);
    for seed in 0..rounds {
        one_round(seed).await;
    }
}
async fn one_round(seed: u64) {
    let t = T::start().await;
    for b in ["AA", "BB", "CC"] { t.board(b).await; }
    let mut dice = Dice(seed * 7919 + 1);
    let people = ["asha", "asha", "bob"];
    let mut devices = vec![];
    for who in people { devices.push(t.phone(who).await); }
    let mut n = 0;
    for _ in 0..25 {
        for (i, who) in people.iter().enumerate() {
            for _ in 0..dice.roll(6) {
                n += 1;
                edit(&devices[i], &mut dice, who, n);
            }
            if dice.roll(3) > 0 { devices[i].sync().await; }
        }
        // Somebody works in the web app meanwhile.
        if dice.roll(4) > 0 && let Ok(p) = t.asha().call(list(None)).await && !p.tickets.is_empty() {
            let i = &p.tickets[dice.roll(p.tickets.len())];
            let (name, to) = (i.name.clone().unwrap(), ["AA", "BB", "CC"][dice.roll(3)]);
            match dice.roll(3) {
                0 => drop(t.bob().call(TicketToBoard { ticket: name, board: to.into() }).await),
                1 => drop(t.bob().call(change(&name, status("done"))).await),
                _ => drop(t.bob().call(place(&name, None)).await),
            }
        }
        if dice.roll(4) == 0 { t.work().await; }
    }
    // The last edits may have deleted a board, whose tickets go in a job.
    for d in &mut devices { d.sync().await; }
    t.work().await;
    for d in &mut devices { d.sync().await; }
    let server = t.phone("bob").await;
    macro_rules! same {
        ($($row:ty),*) => {$(
            for (i, d) in devices.iter().enumerate() { assert_eq!(d.all::<$row>(), server.all::<$row>(), "seed {seed}, device {i}"); }
        )*};
    }
    same!(BoardRow, StatusRow, TicketRow, TicketLinkRow, TicketWatcherRow, CommentRow, ActivityRow);
    let wrong = async |what: &str, sql: &str| assert_eq!(t.rows(sql).await, Vec::<String>::new(), "seed {seed}: {what}");
    wrong("without a number", "SELECT id FROM tacktick__ticket WHERE number IS NULL").await;
    wrong("a number twice", "SELECT board_id || number FROM tacktick__ticket GROUP BY board_id, number HAVING count(*) > 1").await;
    wrong("a number above the last one", "SELECT t.id FROM tacktick__ticket t JOIN tacktick__counter c ON c.id = t.board_id WHERE t.number > c.last").await;
    wrong("without a board", "SELECT id FROM tacktick__ticket WHERE board_id NOT IN (SELECT id FROM tacktick__board)").await;
    wrong("without its status", "SELECT id FROM tacktick__ticket t WHERE NOT EXISTS(SELECT 1 FROM tacktick__status s WHERE s.id = t.status_id AND s.board_id = t.board_id)").await;
    wrong("closed or not", "SELECT t.id FROM tacktick__ticket t JOIN tacktick__status s ON s.id = t.status_id WHERE (s.kind IN ('done', 'cancelled')) <> (t.closed_at IS NOT NULL)").await;
    wrong("two levels", "SELECT t.id FROM tacktick__ticket t JOIN tacktick__ticket p ON p.id = t.parent_id WHERE p.parent_id IS NOT NULL OR p.board_id <> t.board_id").await;
    wrong("relations with nothing", "SELECT other_id FROM tacktick__ticket_link WHERE other_id NOT IN (SELECT id FROM tacktick__ticket)").await;
    wrong("told about themselves", "SELECT id FROM tacktick__notice WHERE by_user = owner_id").await;
    wrong("in a circle", "WITH RECURSIVE w(a, b) AS (SELECT ticket_id, other_id FROM tacktick__ticket_link WHERE kind = 'blocks' UNION SELECT w.a, l.other_id FROM w JOIN tacktick__ticket_link l ON l.ticket_id = w.b AND l.kind = 'blocks') SELECT a FROM w WHERE a = b").await;
    assert!(devices.iter().all(|d| !d.has_unsent()));
}
