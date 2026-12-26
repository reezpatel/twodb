//! How long ordinary transactions take. To compare two versions, keep the program of the first one:
//! `TMPDIR=/dev/shm cargo test --release -p twodb-kernel --test speed -- --ignored --nocapture`
use std::{sync::Mutex, time::Instant};
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod shop_api {
    use twodb_contract::prelude::*;
    contract!("shop", methods = [Work], tables = [OrderRow]);
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct OrderRow {
        pub id: Id<OrderRow>,
        pub user_id: UserId,
        #[index]
        pub title: String,
        pub price: i64,
        pub note: Option<String>,
    }
    #[method("shop.work", public, spaces = "none")]
    pub struct Work {
        pub kind: String,
        pub n: u32,
    }
    impl Returns for Work {
        type Output = ();
        type Error = Error;
    }
}
use shop_api::*;

#[table(visible = "server")]
struct LineRow {
    id: Id<LineRow>,
    #[index]
    text: String,
    number: i64,
}

twodb_sdk::plugin!(Shop, inline = "id = 'shop'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");
impl Plugin for Shop {
    fn register(r: &mut Registrar<Self>) {
        r.method(work);
        r.table::<LineRow>();
    }
}

static IDS: Mutex<Vec<(Id<OrderRow>, Id<LineRow>)>> = Mutex::new(vec![]);

async fn work(cx: Cx<Shop>, w: Work) -> Result<()> {
    let (db, n, user) = (cx.db(), w.n, cx.user()?);
    let order = move |i| OrderRow { id: Id::new(), user_id: user, title: format!("order {i}"), price: i, note: None };
    let line = |i| LineRow { id: Id::new(), text: format!("line {i}"), number: i };
    let ids = || IDS.lock().unwrap().iter().copied().take(n as usize).collect::<Vec<_>>();
    match &*w.kind {
        "add one by one" => {
            for i in 0..n as i64 {
                db.insert(&order(i)).await?;
            }
        }
        "add together" => {
            let made = db.tx(move |tx| {
                let rows: Vec<_> = (0..n as i64).map(|i| (order(i), line(i))).collect();
                for (o, l) in &rows {
                    tx.insert(o)?;
                    tx.insert(l)?;
                }
                Ok::<_, Error>(rows.iter().map(|r| (r.0.id, r.1.id)).collect())
            });
            *IDS.lock().unwrap() = made.await?;
        }
        "read one by one" => {
            for (o, _) in ids() {
                db.get::<OrderRow>(o).await?.expect("there");
            }
        }
        "change one by one" => {
            for (o, _) in ids() {
                db.edit(o, |o: &mut OrderRow| o.price += 1).await?;
            }
        }
        "change together" => {
            let ids = ids();
            db.tx(move |tx| {
                for (o, l) in ids {
                    tx.edit(&o, |o: &mut OrderRow| o.price += 1)?;
                    tx.edit(&l, |l: &mut LineRow| l.number += 1)?;
                }
                Ok::<_, Error>(())
            })
            .await?;
        }
        "lists" => {
            for i in 0..n {
                db.all(OrderRow::query().filter(OrderRow::PRICE.gt(i as i64)).order(OrderRow::PRICE.asc()).limit(20)).await?;
            }
        }
        _ => return Err(Error::internal("no such work")),
    }
    Ok(())
}

#[tokio::test]
#[ignore = "measures"]
async fn ordinary_transactions() {
    let t = TestKernel::start(|k| k.plugin::<Shop>()).await;
    let asha = t.as_user("asha");
    asha.call(Work { kind: "add one by one".into(), n: 1 }).await.unwrap();
    for (kind, n) in [("add together", 5000), ("add one by one", 2000), ("read one by one", 5000), ("change one by one", 2000), ("change together", 5000), ("lists", 300)] {
        let mut best = f64::MAX;
        for _ in 0..7 {
            let start = Instant::now();
            asha.call(Work { kind: kind.into(), n }).await.unwrap();
            best = best.min(start.elapsed().as_secs_f64());
        }
        println!("{kind}: {:.2} µs each", best * 1e6 / n as f64);
    }
    // Opening a file prepares everything anew.
    let mut best = f64::MAX;
    for _ in 0..10 {
        let start = Instant::now();
        t.kernel().workspaces().create("Another", user("asha")).await.unwrap();
        best = best.min(start.elapsed().as_secs_f64());
    }
    println!("a new workspace: {:.2} ms", best * 1e3);
}

