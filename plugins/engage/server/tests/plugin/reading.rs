use crate::{*, made_up::internet};

fn plain(id: &str, from: &str, me: &str, subject: &str, text: &str) -> Vec<u8> {
    mail(id, from, me, subject, "", text)
}
fn search(text: &str) -> Search {
    Search { text: text.into(), kinds: vec!["mail".into(), "events".into(), "contacts".into(), "sms".into()], after: None, count: 50 }
}
async fn found(who: &Caller<'_>, text: &str) -> Vec<String> {
    let f = who.call(search(text)).await.unwrap();
    assert!(f.next.is_none());
    f.threads.into_iter().map(|t| t.thread.subject).collect()
}

#[tokio::test]
async fn pages_of_a_list() {
    let t = T::start().await;
    let (asha, me, second) = (t.asha(), address("asha"), address("second"));
    world(&me, |w| for n in 0..57 { w.put(Place::Inbox, THEN + n / 5 * MINUTE, n % 3 == 0, plain(&format!("p{n}"), &format!("p{n}@else.example"), &me, &format!("P{n}"), "x")); });
    world(&second, |w| for n in 0..4 { w.put(Place::Inbox, THEN + n * MINUTE, false, plain(&format!("s{n}"), &format!("s{n}@else.example"), &second, &format!("S{n}"), "x")); });
    let a = t.account(&asha, &me).await;
    let home = t.k.as_user("asha").in_space("home");
    let b = t.account(&home, &second).await;
    let label = LabelRow { id: Id::new(), owner_id: user("asha"), name: "L".into(), color: "#112233".into(), inside: None, position: 1.0 };
    asha.call(SaveLabel { label: label.clone() }).await.unwrap();
    let every: Vec<_> = asha.call(ListThreads { count: 200, ..list("all") }).await.unwrap().threads;
    assert_eq!(every.len(), 57);
    assert!(every.windows(2).all(|w| w[0].thread.last_at >= w[1].thread.last_at));
    for t in every.iter().step_by(2) {
        asha.call(ChangeThreads { add_labels: vec![label.id], starred: Some(true), snooze: Some(Snooze::Until { at: now() + DAY + t.thread.last_at % 7 }), ..change(t.thread.id) }).await.unwrap();
    }
    let ids = |q: ListThreads| {
        let asha = asha.clone();
        async move {
            let (mut all, mut after) = (vec![], None);
            loop {
                let p = asha.call(ListThreads { after, count: 4, ..q.clone() }).await.unwrap();
                assert!(p.threads.len() == 4 || p.next.is_none());
                all.extend(p.threads.iter().map(|t| t.thread.id));
                after = p.next;
                if after.is_none() {
                    return all;
                }
            }
        }
    };
    for (view, label, unread_only, count) in [("all", None, false, 57), ("inbox", None, false, 28), ("snoozed", None, false, 29), ("starred", None, false, 29), ("starred", None, true, 19), ("all", Some(label.id), false, 29), ("snoozed", Some(label.id), true, 19), ("trash", None, false, 0), ("sent", None, false, 0)] {
        let q = ListThreads { label, unread_only, ..list(view) };
        let mut got = ids(q.clone()).await;
        assert_eq!(got.len(), count, "{view}");
        assert_eq!(got, asha.call(ListThreads { count: 200, ..q }).await.unwrap().threads.iter().map(|t| t.thread.id).collect::<Vec<_>>(), "{view}");
        got.sort();
        got.dedup();
        assert_eq!(got.len(), count, "{view}: one was there twice");
    }
    let s = t.threads(&asha, "snoozed").await;
    assert!(s.windows(2).all(|w| w[0].thread.snoozed_until <= w[1].thread.snoozed_until), "who comes back first");
    refused(asha.call(list("odd")).await, "engage.invalid");
    refused(asha.call(ListThreads { after: Some("odd".into()), ..list("all") }).await, "engage.invalid");
    // The space decides, and the accounts that were chosen.
    assert_eq!((t.threads(&home, "all").await.len(), t.threads(&t.k.as_user("asha").in_space("home").in_space("work"), "all").await.len()), (4, 50));
    let both = t.k.as_user("asha").in_space("home").in_space("work");
    assert_eq!(both.call(ListThreads { accounts: vec![b.id], ..list("all") }).await.unwrap().threads.len(), 4);
    assert_eq!(asha.call(ListThreads { accounts: vec![b.id], ..list("all") }).await.unwrap().threads.len(), 0);
    let o = both.call(Start {}).await.unwrap();
    let unread = |id| o.unread.iter().find(|u| u.account == Some(id)).unwrap().count as i64;
    assert_eq!((unread(a.id), unread(b.id)), (t.count("engage__thread WHERE place = 'inbox' AND snoozed_until IS NULL AND last_in_at > seen_at AND account_id = (SELECT id FROM engage__account WHERE name = 'Asha' ORDER BY created_at LIMIT 1)").await, 4));
    assert!(found(&asha, "s1").await.is_empty() && found(&both, "s1").await == ["S1"]);
}

#[tokio::test]
async fn one_conversation_and_its_changes() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| {
        for n in 0..23 {
            let more = if n > 0 { format!("In-Reply-To: <l{}@test>\r\n", n - 1) } else { String::new() };
            w.put(Place::Inbox, THEN + n, false, mail(&format!("l{n}"), "bob@else.example", &me, "Long", &more, &format!("Text {n}")));
        }
        w.put(Place::Inbox, THEN + 50, false, plain("x", "bob@else.example", &me, "Short", "x"));
    });
    t.account(&asha, &me).await;
    let d = t.thread(&asha, "Long").await;
    let id = d.info.thread.id;
    assert_eq!((d.messages.len(), d.bodies.len(), d.info.thread.messages), (23, 20, 23));
    assert!(!d.bodies.iter().any(|b| b.id == d.messages[2].id) && d.bodies.iter().any(|b| b.id == d.messages[3].id));
    assert_eq!(asha.call(GetThread { id, older_texts: true }).await.unwrap().bodies.len(), 23);
    refused(asha.call(GetThread { id: Id::new(), older_texts: true }).await, "engage.not_found");

    let is = async |view: &str| t.shown(&asha, view).await;
    asha.call(ChangeThreads { read: Some(true), ..change(id) }).await.unwrap();
    assert_eq!(is("inbox").await, ["Short:1*", "Long:23"]);
    asha.call(ChangeThreads { read: Some(false), ..change(id) }).await.unwrap();
    assert_eq!(is("inbox").await, ["Short:1*", "Long:23*"]);
    // All or none.
    let short = t.thread(&asha, "Short").await.info.thread.id;
    refused(asha.call(ChangeThreads { ids: vec![short, Id::new()], place: Some("trash".into()), ..change(id) }).await, "engage.not_found");
    refused(asha.call(ChangeThreads { ids: vec![], ..change(id) }).await, "engage.invalid");
    refused(asha.call(ChangeThreads { place: Some("sent".into()), ..change(id) }).await, "engage.invalid");
    refused(asha.call(ChangeThreads { add_labels: vec![Id::new()], ..change(id) }).await, "engage.not_found");
    assert_eq!(is("inbox").await.len(), 2);
    asha.call(ChangeThreads { ids: vec![short, id, id], place: Some("trash".into()), ..change(id) }).await.unwrap();
    assert_eq!((is("inbox").await.len(), is("trash").await.len(), t.count("engage__bin").await), (0, 2, 2));
    asha.call(ChangeThreads { ids: vec![short, id], place: Some("inbox".into()), ..change(id) }).await.unwrap();
    assert_eq!((is("inbox").await.len(), t.count("engage__bin").await), (2, 0));
    asha.call(ChangeThreads { snooze: Some(Snooze::Until { at: now() + HOUR }), ..change(id) }).await.unwrap();
    assert_eq!((is("inbox").await.len(), is("snoozed").await), (1, vec!["Long:23*".into()]));
    asha.call(ChangeThreads { snooze: Some(Snooze::Never), ..change(id) }).await.unwrap();
    assert_eq!((is("inbox").await.len(), is("snoozed").await.len()), (2, 0));
    // Moving it ends the snooze as well.
    asha.call(ChangeThreads { snooze: Some(Snooze::Until { at: now() + HOUR }), ..change(id) }).await.unwrap();
    asha.call(ChangeThreads { place: Some("archive".into()), ..change(id) }).await.unwrap();
    assert_eq!((is("snoozed").await.len(), is("archive").await.len()), (0, 1));
    // But both at once is what the user wants.
    asha.call(ChangeThreads { place: Some("inbox".into()), snooze: Some(Snooze::Until { at: now() + HOUR }), ..change(id) }).await.unwrap();
    assert_eq!((is("snoozed").await.len(), is("inbox").await.len()), (1, 1));

    // One mail of it.
    let m = d.messages[22].id;
    asha.call(TrashMessage { id: m, back: false }).await.unwrap();
    let after = t.thread(&asha, "Long").await;
    assert_eq!((after.info.thread.messages, &*after.info.thread.snippet, after.messages.len()), (22, "Text 21", 23));
    asha.call(TrashMessage { id: m, back: true }).await.unwrap();
    assert_eq!((t.thread(&asha, "Long").await.info.thread.messages, t.count("engage__bin").await), (23, 0));
    // The only one: then the conversation goes too, and comes back with it, either way.
    let one = t.thread(&asha, "Short").await.messages[0].id;
    asha.call(TrashMessage { id: one, back: false }).await.unwrap();
    assert_eq!(is("trash").await, ["Short:1*"]);
    asha.call(TrashMessage { id: one, back: true }).await.unwrap();
    assert_eq!((is("trash").await.len(), is("inbox").await), (0, vec!["Short:1*".into()]));
    asha.call(TrashMessage { id: one, back: false }).await.unwrap();
    asha.call(ChangeThreads { place: Some("inbox".into()), ..change(short) }).await.unwrap();
    let back = t.thread(&asha, "Short").await;
    assert_eq!((back.messages[0].trashed, back.info.thread.messages, t.count("engage__bin").await), (false, 1, 0));
}

#[tokio::test]
async fn searching() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let day = |d: i64| THEN + d * DAY; // from 9 October 2025
    world(&me, |w| {
        w.put(Place::Inbox, day(0), false, plain("s1", "Carla Creme <carla@else.example>", &me, "Annual report", "The numbers for Köln"));
        w.put(Place::Inbox, day(1), false, plain("s2", "Dan <dan@shop.example>", &me, "Offer", "An annual discount, and a report on it"));
        w.put(Place::Inbox, day(2), false, with_file("s3", &me, "plan.pdf", b"x"));
        w.put(Place::Trash, day(3), false, plain("s4", "Dan <dan@shop.example>", &me, "Thrown report", "x"));
        w.put(Place::Spam, day(4), false, plain("s5", "eve@evil.example", &me, "Spam report", "x"));
        w.put(Place::Sent, day(5), true, plain("s6", &format!("Asha <{me}>"), "Dan <dan@shop.example>", "My report", "for you"));
        w.put(Place::Archive, day(6), true, plain("s7", "Finn <finn@else.example>", &me, "Old things", "x"));
        w.put(Place::Inbox, day(7), false, mail("s8", "Dan <dan@shop.example>", &me, "Re: Offer", "In-Reply-To: <s2@test>\r\n", "Another answer about the report"));
    });
    t.account(&asha, &me).await;
    let label = LabelRow { id: Id::new(), owner_id: user("asha"), name: "Work".into(), color: "#112233".into(), inside: None, position: 1.0 };
    asha.call(SaveLabel { label: label.clone() }).await.unwrap();
    asha.call(ChangeThreads { add_labels: vec![label.id], ..change(t.thread(&asha, "Annual report").await.info.thread.id) }).await.unwrap();
    let is = async |text: &str, want: &[&str]| assert_eq!(found(&asha, text).await, want, "{text}");
    is("report", &["Offer", "My report", "Annual report"]).await;
    is("rep annu", &["Offer", "Annual report"]).await;
    is("\"annual report\"", &["Annual report"]).await;
    is("koln", &["Annual report"]).await;
    is("report -discount", &["Offer", "My report", "Annual report"]).await; // the answer does not have the word
    is("report -köln", &["Offer", "My report"]).await;
    is("from:dan", &["Offer"]).await;
    is("from:dan report", &["Offer"]).await;
    is("to:dan", &["My report"]).await;
    is("from:carla to:dan", &[]).await;
    is("subject:report", &["My report", "Annual report"]).await;
    is("has:file", &["A file"]).await;
    is("has:file report", &[]).await;
    is("label:work", &["Annual report"]).await;
    is("label:WORK report", &["Annual report"]).await;
    is("label:nowhere report", &[]).await;
    is("in:trash", &["Thrown report"]).await;
    is("in:trash report", &["Thrown report"]).await;
    is("in:spam report", &["Spam report"]).await;
    is("in:all report", &["Offer", "My report", "Spam report", "Thrown report", "Annual report"]).await;
    is("in:sent", &["My report"]).await;
    is("in:archive", &["Old things", "My report"]).await;
    is("after:2025-10-15", &["Offer", "Old things"]).await;
    is("before:2025-10-10", &["Annual report"]).await;
    is("before:2025-10-12 after:2025-10-10", &["A file", "Offer"]).await;
    is("", &[]).await;
    is("  ", &[]).await;
    is("\"*:(NEAR", &[]).await;
    // One mail in the trash does not count, although the others do.
    let d = t.thread(&asha, "Offer").await;
    asha.call(TrashMessage { id: d.messages[1].id, back: false }).await.unwrap();
    is("answer", &[]).await;
    is("in:trash answer", &["Offer"]).await;
    let only = asha.call(Search { kinds: vec!["events".into()], ..search("report") }).await.unwrap();
    assert!(only.threads.is_empty());
}

#[tokio::test]
async fn pages_of_a_search() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    // 40 conversations, mixed up: their mails are not next to each other. Every third mail does not fit.
    world(&me, |w| for n in 0..300i64 {
        let c = n * 7 % 40;
        let more = if n >= 40 { format!("In-Reply-To: <q{}@test>\r\n", (0..40).find(|f| f * 7 % 40 == c).unwrap()) } else { String::new() };
        w.put(Place::Inbox, THEN + n / 3, false, mail(&format!("q{n}"), &format!("p{c}@else.example"), &me, &format!("C{c}"), &more, if n % 3 == 0 { "nothing" } else { "a needle" }));
    });
    t.account(&asha, &me).await;
    assert_eq!(t.count("engage__thread").await, 40);
    for text in ["needle", "from:else", "after:2020-01-01", "in:inbox", "needle from:p1"] {
        let all: Vec<_> = asha.call(Search { count: 200, ..search(text) }).await.unwrap().threads.iter().map(|t| t.thread.id).collect();
        assert_eq!(all.len(), if text == "needle from:p1" { 11 } else { 40 }, "{text}");
        for count in [1, 3, 7] {
            let (mut got, mut after) = (vec![], None);
            loop {
                let f = asha.call(Search { after, count, ..search(text) }).await.unwrap();
                assert!(f.threads.len() <= count as usize);
                got.extend(f.threads.iter().map(|t| t.thread.id));
                after = f.next;
                if after.is_none() {
                    break;
                }
                assert!(got.len() < 100);
            }
            assert_eq!(got, all, "{text}, {count} at a time");
        }
    }
}

#[tokio::test]
async fn files_and_the_original() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let bytes = with_file("f1", &me, "my plan.pdf", b"the content");
    world(&me, |w| w.put(Place::Inbox, THEN, false, bytes.clone()));
    t.account(&asha, &me).await;
    let d = t.thread(&asha, "A file").await;
    let (m, png, pdf) = (d.messages[0].id, d.attachments[0].clone(), d.attachments[1].clone());
    let (png, pdf) = if png.kind == "image/png" { (png, pdf) } else { (pdf, png) };
    assert_eq!((&*pdf.name, &*pdf.kind, pdf.size, pdf.content_id.is_none(), png.content_id.as_deref()), ("my plan.pdf", "application/pdf", 11, true, Some("pic1")));
    assert!(d.info.thread.has_files);
    let open = |a: &AttachmentRow| OpenAttachment { message: m, id: a.id, image: None };
    let files = t.k.files().keys().len();
    let link = asha.call(open(&pdf)).await.unwrap();
    assert_eq!((t.k.files().download(&link), t.k.files().keys().len()), (b"the content".to_vec(), files + 1));
    assert!(link.contains("my plan.pdf"));
    asha.call(open(&pdf)).await.unwrap();
    assert_eq!(t.k.files().keys().len(), files + 1, "taken out only once");
    // Two at the same time.
    let (a, b) = tokio::join!(asha.call(open(&png)), asha.call(open(&png)));
    assert_eq!((t.k.files().download(&a.unwrap()), t.k.files().download(&b.unwrap())), (b"\x89PNG\r\n\x1a\npicture".to_vec(), b"\x89PNG\r\n\x1a\npicture".to_vec()));
    refused(asha.call(OpenAttachment { image: Some("small".into()), ..open(&pdf) }).await, "file.not_an_image");
    refused(asha.call(OpenAttachment { image: Some("tiny".into()), ..open(&pdf) }).await, "engage.invalid");
    refused(asha.call(OpenAttachment { id: Id::new(), ..open(&pdf) }).await, "engage.not_found");

    let link = asha.call(OpenOriginal { id: m }).await.unwrap();
    assert_eq!((t.k.files().download(&link), link.contains("A file.eml")), (bytes.clone(), true));
    // The original could not be saved: it comes from the provider, also for the files.
    t.sql("UPDATE engage__message SET original = NULL; UPDATE engage__attachment SET file = NULL").await;
    assert_eq!(t.k.files().download(&asha.call(open(&pdf)).await.unwrap()), b"the content");
    assert_eq!(t.k.files().download(&asha.call(OpenOriginal { id: m }).await.unwrap()), bytes);
    assert_eq!(t.count("engage__message WHERE original IS NOT NULL").await, 1);
    t.sql("UPDATE engage__message SET original = NULL").await;
    world(&me, |w| w.mails.clear());
    refused(asha.call(OpenOriginal { id: m }).await, "engage.not_found");
    world(&me, |w| w.fails.insert("get", engage_core::provider::ProviderError::SignIn));
    refused(asha.call(OpenOriginal { id: m }).await, "engage.needs_sign_in");
}

#[tokio::test]
async fn a_full_storage_does_not_stop_mail() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.k.workspace().set_file_limit(Some(100)).await.unwrap();
    let bytes = with_file("f1", &me, "plan.pdf", b"the content");
    world(&me, |w| w.put(Place::Inbox, THEN, false, bytes.clone()));
    t.account(&asha, &me).await;
    let d = t.thread(&asha, "A file").await;
    assert_eq!(d.messages[0].original, None);
    t.k.workspace().set_file_limit(None).await.unwrap();
    let pdf = d.attachments.iter().find(|a| a.content_id.is_none()).unwrap();
    assert_eq!(t.k.files().download(&asha.call(OpenAttachment { message: pdf.message_id, id: pdf.id, image: None }).await.unwrap()), b"the content");
}

#[tokio::test]
async fn pictures_from_the_internet() {
    let t = T::start().await;
    let (asha, me, net) = (t.asha(), address("asha"), internet());
    let all = ["/picture.png?a=1&amp;b=2", "/page", "/moved", "/inside", "/gone"].map(|p| format!("<img src=\"{net}{p}\">")).concat();
    let html = |id: &str, body: &str| mail(id, "bob@else.example", &me, id, "Content-Type: text/html\r\n", body);
    world(&me, |w| w.put(Place::Inbox, THEN, false, html("pics", &format!("<p>x</p>{all}<img src=\"http://10.0.0.1/a.png\">"))));
    t.account(&asha, &me).await;
    let m = t.thread(&asha, "pics").await.messages[0].id;
    let load = |path: &str| LoadImage { message: m, url: if path.starts_with("http") { path.into() } else { format!("{net}{path}") } };
    let p = asha.call(load("/picture.png?a=1&b=2")).await.unwrap();
    assert_eq!((&*p.kind, &*p.data), ("image/png", "iVBORw0KGgpzbWFsbA=="));
    assert_eq!(asha.call(load("/moved")).await.unwrap().kind, "image/png");
    refused(asha.call(load("/picture.png")).await, "engage.invalid"); // not in the mail
    refused(asha.call(load("")).await, "engage.invalid");
    refused(asha.call(load("/page")).await, "engage.cannot_connect");
    refused(asha.call(load("/gone")).await, "engage.cannot_connect");
    refused(asha.call(load("/inside")).await, "address.private");
    refused(asha.call(load("http://10.0.0.1/a.png")).await, "address.private");
}

#[tokio::test]
async fn leaving_a_list() {
    let t = T::start().await;
    let (asha, me, net) = (t.asha(), address("asha"), internet());
    let signed = "List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n";
    world(&me, |w| {
        w.put(Place::Inbox, THEN, false, mail("by mail", "l@else.example", &me, "by mail", "List-Unsubscribe: <mailto:leave@else.example?subject=out>\r\n", "x"));
        w.put(Place::Inbox, THEN, false, mail("by request", "l@else.example", &me, "by request", &format!("List-Unsubscribe: <{net}/leave>\r\n{signed}"), "x"));
        w.put(Place::Inbox, THEN, false, mail("by page", "l@else.example", &me, "by page", "List-Unsubscribe: <https://else.example/leave>\r\n", "x"));
        w.put(Place::Inbox, THEN, false, mail("nothing", "l@else.example", &me, "nothing", "", "x"));
    });
    t.account(&asha, &me).await;
    let id = async |s: &str| Unsubscribe { id: t.thread(&asha, s).await.messages[0].id };
    refused(asha.call(id("nothing").await).await, "engage.invalid");
    let e = asha.call(id("by page").await).await.unwrap_err();
    assert!(e.code == "engage.invalid" && e.message.contains("https://else.example/leave"), "{e}");
    let web = asha.call(id("by request").await).await;
    // Only https may be asked by itself, so here it is a page.
    assert!(web.is_ok() || web.unwrap_err().message.contains("/leave"));
    asha.call(id("by mail").await).await.unwrap();
    asha.call(id("by mail").await).await.unwrap();
    t.work().await;
    asha.call(id("by mail").await).await.unwrap();
    t.work().await;
    let sent = world(&me, |w| w.sent.clone());
    assert_eq!((sent.len(), sent[0].recipients.clone()), (1, vec!["leave@else.example".into()]));
    assert!(String::from_utf8_lossy(&sent[0].bytes).contains("Subject: out"));
}

#[tokio::test]
async fn labels_and_people() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| {
        w.put(Place::Inbox, THEN, false, plain("p1", "Bea <bea@else.example>", &me, "One", "x"));
        w.put(Place::Inbox, THEN + 1, false, plain("p2", "Ben <other@else.example>", &me, "Two", "x"));
        w.put(Place::Sent, THEN + 2, true, plain("p3", &me, "Ben <other@else.example>", "Three", "x"));
        w.put(Place::Inbox, THEN + 3, false, plain("p4", "Beate <blocked@else.example>", &me, "Four", "x"));
    });
    t.account(&asha, &me).await;
    let l = |name: &str, inside| LabelRow { id: Id::new(), owner_id: user("asha"), name: name.into(), color: "#112233".into(), inside, position: 1.0 };
    let (a, save) = (l(" A ", None), |label: &LabelRow| SaveLabel { label: label.clone() });
    let (b, c) = (l("B", Some(a.id)), l("C", None));
    asha.call(save(&a)).await.unwrap();
    asha.call(save(&b)).await.unwrap();
    let c = LabelRow { inside: Some(b.id), ..c };
    asha.call(save(&c)).await.unwrap();
    for bad in [LabelRow { inside: Some(c.id), ..a.clone() }, LabelRow { inside: Some(a.id), ..a.clone() }, l("", None), l("X", Some(Id::new())), LabelRow { color: "red".into(), ..l("X", None) }] {
        refused(asha.call(save(&bad)).await, "engage.invalid");
    }
    let id = t.thread(&asha, "One").await.info.thread.id;
    asha.call(ChangeThreads { add_labels: vec![a.id, b.id], ..change(id) }).await.unwrap();
    asha.call(ChangeThreads { add_labels: vec![b.id], remove_labels: vec![a.id, c.id], ..change(id) }).await.unwrap();
    assert_eq!(t.thread(&asha, "One").await.info.labels, [b.id]);
    asha.call(DeleteLabel { id: b.id }).await.unwrap();
    t.work().await;
    let all = asha.call(Start {}).await.unwrap().labels;
    assert_eq!((all.len(), &*all.iter().find(|l| l.id == a.id).unwrap().name, all.iter().find(|l| l.id == c.id).unwrap().inside), (2, "A", Some(a.id)));
    assert!(t.thread(&asha, "One").await.info.labels.is_empty() && t.count("engage__thread_label").await == 0);

    asha.call(SaveSender { address: "blocked@else.example".into(), show_images: Some(true), blocked: Some(true) }).await.unwrap();
    let names = async |s: &str| asha.call(SuggestPeople { text: s.into() }).await.unwrap().into_iter().map(|p| p.address).collect::<Vec<_>>();
    assert_eq!(names("be").await, ["other@else.example", "bea@else.example"], "whom the user wrote to comes first");
    assert_eq!((names("OTHER").await.len(), names(" ").await.len(), names("%").await.len()), (1, 0, 0));
    asha.call(SaveSender { address: "new@else.example".into(), show_images: Some(true), blocked: None }).await.unwrap();
    refused(asha.call(SaveSender { address: "x".into(), show_images: Some(true), blocked: None }).await, "engage.invalid");
    assert_eq!(asha.call(ListSenders {}).await.unwrap().len(), 2);
}

/// What comes later answers with nothing, so the screens work.
#[tokio::test]
async fn what_comes_with_the_next_step() {
    let t = T::start().await;
    let asha = t.asha();
    assert!(asha.call(ListEvents { from: 0, until: 1, calendars: vec![] }).await.unwrap().is_empty());
    let p = asha.call(ListSmsThreads { lines: vec![], view: "inbox".into(), after: None, count: 5 }).await.unwrap();
    assert!(p.threads.is_empty());
    let phone = t.k.device::<engage_api::Contract>("asha").await;
    let c = ContactGroupRow { id: Id::new(), owner_id: user("asha"), name: "x".into() };
    phone.insert(&c, &[]);
    let mut phone = phone;
    assert_eq!(phone.sync().await.refused[0].code, "engage.not_yet");
}
