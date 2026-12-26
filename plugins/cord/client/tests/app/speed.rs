//! 200,000 messages in 500 chats, one of them with 50,000. With `-- --nocapture` for the times.
use crate::common::*;
use cord_api::*;
use std::{future::Future, time::{Duration, Instant}};
use twodb_contract::prelude::*;

/// The median of 9 tries. The build for tests is slower than a real one, and other tests run at the same time.
async fn fast<F: Future>(what: &str, most: u64, f: impl Fn() -> F) -> F::Output {
    let (mut times, mut last) = (vec![], None);
    for _ in 0..9 {
        let began = Instant::now();
        last = Some(f().await);
        times.push(began.elapsed());
    }
    times.sort();
    println!("{what}: {:.1} ms", times[4].as_secs_f64() * 1000.0);
    assert!(times[4] < Duration::from_millis(most), "{what} takes {:?}", times[4]);
    last.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn two_hundred_thousand_messages() {
    let s = start().await;
    let p = s.people(&["Ben Cho", "Cleo Diaz", "Dan Eck"]).await;
    let (asha, ben, now) = (p[0].id, p[1].id, now());
    s.sql(format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
         INSERT INTO cord__chat(id, kind, title, about, who_writes, created_by, created_at) SELECT printf('%026d', i), 'group', 'Group ' || i, '', 'all', '{asha}', 1 FROM n;
         INSERT INTO cord__member(chat_id, user_id, admin, added_by, joined_at) SELECT c.id, p.id, p.id = '{asha}', '{asha}', 1 FROM cord__chat c, cord__person p;
         INSERT INTO cord__my_chat(user_id, chat_id, read, mentions) SELECT '{asha}', id, 290, 1 FROM cord__chat")).await;
    s.sql(format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000), m AS (SELECT i, CASE WHEN i <= 50000 THEN 1 ELSE 2 + (i - 50001) % 499 END AS c FROM n)
         INSERT INTO cord__message(id, chat_id, number, sender_id, kind, text, notice, also_in_chat, forwarded, sent_at)
         SELECT printf('%026d', i), printf('%026d', c), row_number() OVER (PARTITION BY c ORDER BY i), CASE i % 3 WHEN 0 THEN '{asha}' ELSE '{ben}' END, 'text',
                'message ' || i || CASE WHEN i % 1000 = 0 THEN ' rare' ELSE ' about lunch and other things' END, 'null', 0, 0, {now} - (200000 - i) * 480000 FROM m;
         UPDATE cord__message SET thread_id = printf('%026d', 49000) WHERE id > printf('%026d', 49000) AND id <= printf('%026d', 49050);
         INSERT INTO cord__my_thread(user_id, message_id, chat_id, follows, read) VALUES('{asha}', printf('%026d', 49000), printf('%026d', 1), 1, 0);
         UPDATE cord__my_chat SET read = 49900 WHERE chat_id = printf('%026d', 1)")).await;
    let began = Instant::now();
    let d = Device::new(&s, &p[0]).await;
    println!("first download: {:.1} s", began.elapsed().as_secs_f64());
    d.until("arrived", |d| d.rows::<ReceiptRow>().len() >= 500).await;
    d.sync().await;
    let big: Id<ChatRow> = format!("{:026}", 1).parse().unwrap();
    let all = fast("the list of chats", 900, || d.start(Start {})).await.unwrap();
    assert_eq!(all.chats.len(), 500);
    let page = fast("the end of the long chat", 100, || d.list_messages(list(big))).await.unwrap();
    assert_eq!((page.messages.len(), page.more_before), (50, true));
    let page = fast("in its middle", 100, || d.list_messages(ListMessages { around: Some(format!("{:026}", 25_000).parse().unwrap()), ..list(big) })).await.unwrap();
    assert!(page.more_before && page.more_after);
    fast("a thread", 100, || d.list_messages(ListMessages { thread: Some(format!("{:026}", 49_000).parse().unwrap()), ..list(big) })).await.unwrap();
    let find = |text: &str, chat| Search { text: text.into(), chat, sender: None, after: None, count: 50 };
    fast("search for a rare word", 200, || d.search(find("rare", None))).await.unwrap();
    let common = fast("for one that is everywhere", 200, || d.search(find("lunch", None))).await.unwrap();
    assert_eq!(common.messages.len(), 50);
    fast("in one chat", 200, || d.search(find("rare", Some(big)))).await.unwrap();
    fast("nothing found", 200, || d.search(find("xylophone", None))).await.unwrap();
    fast("write", 150, || d.send(SendMessage { ..write(asha, big, "one more") })).await.unwrap();
    fast("read", 100, || d.mark_read(MarkRead { chat: big, thread: None, number: 49_950 })).await.unwrap();
    fast("one chat", 100, || d.get_chat(GetChat { id: big })).await.unwrap();
}
