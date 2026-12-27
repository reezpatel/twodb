//! How long large ones take. Not run by itself: `cargo test -p kinetic --test plugin --release -- --ignored --nocapture speed`
use super::*;
use std::time::Instant;

#[tokio::test]
#[ignore = "measures"]
async fn speed() {
    let t = T::new().await;
    for rounds in [100, 300, 1000] {
        let mut steps = vec![for_each("each", &format!("{{{{ range({rounds}) | list }}}}"), 10, None)];
        steps.extend((0..9).map(|i| inside("each", set(&format!("s{i}"), json!("{{ entry }}")))));
        let id = t.published(chain(steps)).await;
        let begin = Instant::now();
        let run = t.start(id, Value::Null).await;
        t.jobs().await;
        let took = begin.elapsed();
        let begin = Instant::now();
        let r = t.run(run).await;
        assert_eq!(r.state(), RunState::Done, "{:?}", r.d.info);
        println!("{rounds} rounds, {} steps: {took:?}, {:?} each; opened in {:?}", r.d.steps.len(), took / r.d.steps.len() as u32, begin.elapsed());
    }
}

/// The list of runs, with 100,000 of them in 20 workflows.
#[tokio::test]
#[ignore = "measures"]
async fn speed_of_the_list() {
    let t = T::new().await;
    let mut ids = vec![];
    for _ in 0..20 {
        let id = t.published(chain(vec![set("a", json!(1))])).await;
        t.start(id, Value::Null).await;
        ids.push(id);
    }
    t.jobs().await;
    t.k.workspace()
        .transaction(|c| {
            let mut q = c.prepare("SELECT name FROM pragma_table_info('kinetic__run')").map_err(Error::internal)?;
            let columns: std::result::Result<Vec<String>, _> = q.query_map([], |r| r.get(0)).map_err(Error::internal)?.collect();
            let columns = columns.map_err(Error::internal)?;
            let new: Vec<_> = columns.iter().map(|c| match &**c { "id" => "substr(r.id, 1, 18) || printf('%08d', n.i)".into(), "created_at" => "r.created_at - n.i * 1000".into(), c => format!("r.{c}") }).collect();
            c.execute(&format!("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO kinetic__run ({}) SELECT {} FROM kinetic__run r, n", columns.join(", "), new.join(", ")), []).map(|n| println!("{n} runs")).map_err(Error::internal)
        })
        .await
        .unwrap();
    for (name, workflow, states) in [("all", None, vec![]), ("of one workflow", Some(ids[3]), vec![]), ("failed, there are none", None, vec![RunState::Failed]), ("failed, of one workflow", Some(ids[3]), vec![RunState::Failed])] {
        let begin = Instant::now();
        let n = t.asha().call(ListRuns { workflow, states, before: None, count: 50 }).await.unwrap().len();
        println!("{name}: {n} in {:?}", begin.elapsed());
    }
}
