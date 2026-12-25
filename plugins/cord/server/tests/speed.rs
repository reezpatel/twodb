//! Alone, so that no other test runs at the same time.
use cord::Cord;
use cord_api::*;
use std::time::{Duration, Instant};
use twodb_sdk::{Error, Id, Json};
use twodb_sdk_test::{TestKernel, user};

/// 200,000 messages in 500 chats. The build for tests is slower than a real one. The median of 9 tries counts.
#[tokio::test]
async fn two_hundred_thousand_messages() {
    let t = TestKernel::start(|k| k.plugin::<Cord>()).await;
    let sql = async |text: String| t.workspace().transaction(move |c| c.execute_batch(&text).map_err(Error::internal)).await.unwrap();
    let one = async |text: &'static str| t.workspace().transaction(move |c| c.query_row(text, [], |r| r.get::<_, String>(0)).map_err(Error::internal)).await.unwrap();
    for who in ["asha", "ben", "cleo", "dan"] {
        t.as_user(who).call(Start {}).await.unwrap();
    }
    let (asha, ben, now) = (user("asha"), user("ben"), cord_core::now());
    sql(format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
         INSERT INTO cord__chat(id, kind, title, about, who_writes, created_by, created_at) SELECT printf('%026d', i), 'group', 'Group ' || i, '', 'all', '{asha}', 1 FROM n;
         INSERT INTO cord__member(chat_id, user_id, admin, added_by, joined_at) SELECT c.id, p.id, p.id = '{asha}', '{asha}', 1 FROM cord__chat c, cord__person p WHERE p.name IN ('asha', 'ben', 'cleo', 'dan')
    ")).await;
    // One chat has 50,000, the others 300 each. Over three years, one every 8 minutes.
    sql(format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000), m AS (SELECT i, CASE WHEN i <= 50000 THEN 1 ELSE 2 + (i - 50001) % 499 END AS c, CASE WHEN i <= 50000 THEN i ELSE 1 + (i - 50001) / 499 END AS nr FROM n)
         INSERT INTO cord__message(id, chat_id, number, thread_id, sender_id, kind, text, sent_at, notice)
         SELECT printf('%026d', i), printf('%026d', c), nr, CASE WHEN i % 10 = 0 AND nr > 20 AND c = 1 THEN printf('%026d', i - 11 - i % 20) END, CASE i % 3 WHEN 0 THEN '{asha}' ELSE '{ben}' END, 'text',
           'Message ' || i || ' about word' || (i % 997) || CASE WHEN i % 50 = 0 THEN ' https://example.com' ELSE '' END, {now} - (200000 - i) * 480000, 'null' FROM m;
         INSERT INTO cord__reaction(message_id, user_id, emoji, chat_id, at) SELECT id, '{ben}', '👍', chat_id, 1 FROM cord__message WHERE number % 7 = 0;
         INSERT INTO cord__attachment(id, chat_id, message_id, name, kind, size, preview, place, arrived) SELECT id, chat_id, id, 'x', CASE WHEN number % 3 = 0 THEN 'image/png' ELSE 'application/pdf' END, 1, '', 'a0', 1 FROM cord__message WHERE number % 25 = 0;
         INSERT INTO cord__my_chat(user_id, chat_id, read, cleared, mentions) SELECT '{asha}', id, CASE WHEN id = printf('%026d', 1) THEN 49900 ELSE 280 END, 0, 1 FROM cord__chat;
         INSERT INTO cord__receipt(chat_id, user_id, delivered, read) SELECT id, '{ben}', 250, 250 FROM cord__chat;
         INSERT INTO cord__my_thread(user_id, message_id, chat_id, follows, read) SELECT '{asha}', thread_id, chat_id, 1, 40000 FROM cord__message WHERE thread_id IS NOT NULL GROUP BY thread_id LIMIT 300;"
    )).await;
    assert_eq!(one("SELECT (SELECT count(*) FROM cord__message) || ' ' || (SELECT count(*) FROM cord__chat)").await, "200000 500");
    let big: Id<ChatRow> = "00000000000000000000000001".parse().unwrap();
    let top: Id<MessageRow> = one("SELECT thread_id FROM cord__message WHERE thread_id IS NOT NULL ORDER BY number DESC LIMIT 1").await.parse().unwrap();
    // The machines of GitHub are several times slower.
    let limit = Duration::from_millis(if std::env::var_os("CI").is_some() { 400 } else { 100 });
    let mut slow = vec![];
    macro_rules! time {
        ($name:literal, $call:expr) => {{
            let mut all = vec![];
            for n in 0..9usize {
                let request = $call(n);
                let began = Instant::now();
                t.as_user("asha").call(request).await.unwrap();
                all.push(began.elapsed());
            }
            all.sort();
            eprintln!("{:>20} {:6.1} ms", $name, all[4].as_secs_f64() * 1000.0);
            if all[4] > limit { slow.push(($name, all[4])) }
        }};
    }
    let list = || ListMessages { chat: big, thread: None, before: None, after: None, around: None, count: 0 };
    let find = |text: &str| Search { text: text.into(), chat: None, sender: None, after: None, count: 0 };
    let media = |kind: &str| ListMedia { chat: big, kind: kind.into(), after: None, count: 50 };
    let info = t.as_user("asha").call(GetChat { id: big }).await.unwrap();
    assert!(info.unread > 50 && info.receipts.len() == 1);
    time!("start", |_| Start {});
    time!("one chat", |_| GetChat { id: big });
    time!("newest", |_| list());
    time!("in the middle", |n| ListMessages { before: Some(25_000 + n as i64), count: 100, ..list() });
    time!("around", |_| ListMessages { around: Some(top), count: 100, ..list() });
    time!("thread", |_| ListMessages { thread: Some(top), ..list() });
    time!("threads", |_| ListThreads { unread: false, after: None, count: 50 });
    time!("pictures", |_| media("pictures"));
    time!("files", |_| media("files"));
    time!("links", |_| media("links"));
    time!("search", |_| find("word13"));
    time!("search everywhere", |_| find("about"));
    time!("search nothing", |_| find("nowhere"));
    time!("next page", |_| Search { after: Some(format!("{}.{big}", now - 50_000 * 480_000)), ..find("about") });
    time!("search in a chat", |_| Search { chat: Some(big), ..find("word13") });
    time!("by person", |_| Search { sender: Some(ben), ..find("") });
    time!("starred", |_| ListStarred { after: None, count: 50 });
    time!("send", |n| SendMessage { message: new(big, n), attachments: vec![] });
    time!("react", |n| React { message: top, emoji: "👍".into(), on: n % 2 == 0 });
    time!("read", |n| MarkRead { chat: big, thread: None, number: 49_950 + n as i64 });
    assert!(slow.is_empty(), "{slow:?}");
}

fn new(chat: Id<ChatRow>, n: usize) -> MessageRow {
    MessageRow {
        id: Id::new(), chat_id: chat, number: None, thread_id: None, also_in_chat: false, quote_id: None, sender_id: user("asha"), kind: "text".into(), text: format!("new {n}"), call_id: None,
        notice: Json(None), forwarded: false, via: None, sent_at: 0, edited_at: None, deleted_at: None,
    }
}
