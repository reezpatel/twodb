//! The server is killed in the middle of things.
use crate::*;

struct Dice(u64);
impl Dice {
    fn next(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// Everything that is saved ends right, no matter where it was cut off. What was sent to others may have been sent twice.
#[tokio::test]
async fn killed_again_and_again() {
    let t = T::new().await;
    let board = t.asha().call(tacktick_api::CreateBoard { name: "Board".into(), prefix: "TT".into(), mode: "task".into() }).await.unwrap().board.id;
    let mut g = chain(vec![
        http("first", "POST", t.world.url("/count-first")),
        for_each("each", "{{ range(5) | list }}", 3, None),
        inside("each", http("ask", "GET", t.world.url("/count-{{ round }}"))),
        inside("each", action("ticket", "tacktick.ticket.create", json!({ "board": board, "title": "Round {{ round }}" }))),
        does("wait", Does::Wait { until: Until::Seconds { seconds: "1".into() } }),
        set("end", json!("{{ steps.each | map(attribute='ticket.title') | list }}")),
    ]);
    g.lines.push(line("_ask", None, "_ticket"));
    let id = t.create_with(g, Rules { at_once: 20, ..Rules::default() }).await;
    t.publish("asha", id).await;
    let mut dice = Dice(0x9E37_79B9_7F4A_7C15);
    let mut runs = vec![];
    let mut killed = 0;
    for n in 0..12 {
        runs.push(t.start(id, Value::Null).await);
        for _ in 0..12 {
            let time = Duration::from_micros(dice.next(3000 + n * 1000));
            // Dropped wherever it is just then.
            if tokio::time::timeout(time, t.k.run_jobs()).await.is_err() {
                killed += 1;
            }
            // As at the next start.
            tokio::time::sleep(Duration::from_millis(3)).await;
            t.k.workspace().transaction(|c| c.execute("UPDATE _kernel_job SET state = 0, tries = max(tries - 1, 0) WHERE state = 1", []).map(drop).map_err(Error::internal)).await.unwrap();
        }
    }
    assert!(killed > 50, "only {killed}");
    for _ in 0..4 {
        t.pass(5).await;
    }
    for run in &runs {
        let r = t.run(*run).await;
        // A step that was killed five times gives up, and says so.
        if r.state() == RunState::Failed {
            assert!(r.d.info.about.as_ref().unwrap().contains("again and again"), "{:?}", r.d.info);
            continue;
        }
        assert_eq!((r.state(), r.output("end").await), (RunState::Done, json!(["Round 0", "Round 1", "Round 2", "Round 3", "Round 4"])));
        assert_eq!((r.steps("ask").len(), r.steps("ticket").len()), (5, 5));
    }
    let good = futures_count(&t, &runs).await;
    assert!(good >= 8, "only {good}");
    // The ticket has an id of its step, so there is never a second one.
    let mut tickets = 0;
    let mut after = None;
    loop {
        let p = t.asha().call(tacktick_api::ListTickets { board: None, filter: Default::default(), sort: String::new(), after, count: 100 }).await.unwrap();
        tickets += p.tickets.len();
        after = p.next;
        if after.is_none() {
            break;
        }
    }
    assert!(tickets >= good * 5 && tickets <= runs.len() * 5, "{tickets}");
}
async fn futures_count(t: &T, runs: &[Id<Run>]) -> usize {
    let mut n = 0;
    for r in runs {
        n += (t.run(*r).await.state() == RunState::Done) as usize;
    }
    n
}
