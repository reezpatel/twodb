//! Several workspaces in one app, and servers that are not the right one.
use crate::common::{shop_api::*, *};
use serde_json::json;
use std::{sync::Arc, time::Duration};
use tokio::{io::AsyncReadExt, net::TcpListener, time::timeout};
use tokio_rustls::{TlsAcceptor, rustls::{ServerConfig, pki_types::PrivateKeyDer}};
use twodb_client::{Client, HomeId, Workspace};
use twodb_contract::Row;
use twodb_identity::Ticket;

async fn open(c: &Client, id: HomeId) -> Workspace {
    let w = c.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    w
}

/// Two workspaces of one user, and another user in the first of them.
#[tokio::test(flavor = "multi_thread")]
async fn workspaces_do_not_mix() {
    let s = start().await;
    let i = s.server.identity();
    let root = i.sign_in(login("root"), Ticket::None).await.unwrap();
    let second = i.create_workspace(&root.account, "Second").await.unwrap();
    let key2 = i.add_device(&root.account, None, "Hub", &[second]).await.unwrap().remove(0).key;
    let (_, key3) = s.member("ben").await;
    let p = Phone::new();
    let c = p.open().await;
    let mut all = vec![];
    for key in [&s.key, &key2, &key3] {
        let id = s.pair(&c, key).await;
        all.push(open(&c, id).await);
    }
    let ids: std::collections::HashSet<_> = all.iter().map(|w| w.home().id).collect();
    assert_eq!((ids.len(), c.homes().len()), (3, 3));
    let mut watch = all[1].watch(&["shop__item", "shop__note"]).unwrap();
    add(&all[0], "one");
    all[0].edit(|tx| tx.insert(&note(s.user(), "private"))).unwrap();
    all[0].select_spaces(&[general(&all[0])]).unwrap();
    for w in &all {
        w.sync_now().await.unwrap();
    }
    assert_eq!([titles(&all[0]), titles(&all[1]), titles(&all[2])], [vec!["one".to_string()], vec![], vec!["one".into()]]);
    let notes = |w: &Workspace| w.read(|r| r.count(NoteRow::query())).unwrap();
    assert_eq!([notes(&all[0]), notes(&all[1]), notes(&all[2])], [1, 0, 0]);
    assert!(timeout(Duration::from_millis(200), watch.next()).await.is_err(), "nothing changed there");
    assert!(all[1].selected_spaces().is_empty() && all[2].selected_spaces().is_empty());
    let name = |n: &str, w: &Workspace| p.secrets.get(&format!("twodb.{}.{n}", w.home().id)).unwrap().unwrap();
    for n in ["key", "database"] {
        assert!(name(n, &all[0]) != name(n, &all[1]) && name(n, &all[0]) != name(n, &all[2]));
    }

    // Signing out of one leaves the others, also after a restart.
    add(&all[1], "two");
    all[1].sync_now().await.unwrap();
    assert!(c.sign_out(all[0].home().id, false).await.unwrap());
    all[1].sync_now().await.unwrap();
    all[2].sync_now().await.unwrap();
    c.close();
    let c = p.open().await;
    assert_eq!(c.homes().len(), 2);
    assert_eq!(titles(&open(&c, all[1].home().id).await), ["two"]);
    assert_eq!(titles(&open(&c, all[2].home().id).await), ["one"]);
}

/// Somebody between the app and the server.
#[tokio::test(flavor = "multi_thread")]
async fn a_wrong_certificate() {
    let made = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
    let key = PrivateKeyDer::try_from(made.signing_key.serialize_der()).unwrap();
    let provider = Arc::new(tokio_rustls::rustls::crypto::aws_lc_rs::default_provider());
    let config = ServerConfig::builder_with_provider(provider).with_safe_default_protocol_versions().unwrap().with_no_client_auth().with_single_cert(vec![made.cert.der().clone()], key).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("https://localhost:{}", listener.local_addr().unwrap().port());
    let (tell, mut got) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Ok((app, _)) = listener.accept().await {
            if let Ok(mut app) = TlsAcceptor::from(Arc::new(config.clone())).accept(app).await {
                let mut some = [0; 100];
                if let Ok(n @ 1..) = app.read(&mut some).await {
                    let _ = tell.send(some[..n].to_vec());
                }
            }
        }
    });

    let s = start().await;
    let p = Phone::new();
    assert_eq!(p.open().await.start_pairing(&address, "Phone").await.err().unwrap().code, "server.wrong_certificate");
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "not sent");
    c.close();
    let file = p.folder.path().join("homes.json");
    let homes = std::fs::read_to_string(&file).unwrap();
    std::fs::write(&file, homes.replace(&s.url, &address)).unwrap();
    let (c, w) = p.reopen().await;
    assert_eq!(w.sync_now().await.unwrap_err().code, "server.wrong_certificate");
    assert_eq!(w.call(Add { a: 1, b: 1 }).await.unwrap_err().code, "server.wrong_certificate");
    assert_eq!((titles(&w), w.state().unsent), (vec!["not sent".to_string()], true));
    assert!(got.try_recv().is_err(), "not even the key was sent");
    c.close();
    std::fs::write(&file, homes).unwrap();
    s.net.set(Mode::Works);
    let (_c, w) = p.reopen().await;
    w.sync_now().await.unwrap();
    assert!(!w.state().unsent);
}

/// Replies that are JSON, but not from TwoDB, or damaged.
#[tokio::test(flavor = "multi_thread")]
async fn nonsense() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    add(&w, "kept");
    for body in ["{}", "[]", "null", "5", r#"{"result":7}"#, r#"{"error":null}"#, "\u{0}\u{1}\u{2}\u{3}", r#"{"jsonrpc":"2.0","id":1,"result":"text"}"#] {
        s.net.says("200 OK", body);
        assert_eq!(w.call(Add { a: 1, b: 2 }).await.unwrap_err().code, "server.failed", "{body}");
        assert!(w.sync_now().await.is_err(), "{body}");
        assert!(c.start_pairing(&s.url, "x").await.is_err(), "{body}");
    }
    s.net.says("200 OK", r#"{"ok":true}"#);
    assert_eq!(w.call_json("shop.add", json!({ "a": 1, "b": 2 })).await.unwrap_err().code, "server.failed");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    assert_eq!((titles(&w), w.state().unsent), (vec!["kept".to_string()], false));
}
