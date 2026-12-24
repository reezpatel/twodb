//! The real server with the made-up plugin, and a browser that a script drives.
use super::{Engage, STORAGE, TRAP, storage, world};
use crate::common::{self, settings};
use axum::{extract::Path, response::Html, routing::{get, post}};
use std::{fmt::Write, sync::{Arc, Mutex}};
use tokio::net::TcpListener;
use twodb_server::Server;

/// Runs a script of `tests` in a browser, with a new server and new sample data. Once in each process, as the data
/// is in a static.
pub async fn in_a_browser(script: &str) {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (storage, files) = storage(url.clone()).await;
    STORAGE.set(storage.clone()).unwrap();

    // Everything a mail tries to load comes here, and nothing may.
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let trap = TcpListener::bind("127.0.0.1:0").await.unwrap();
    TRAP.set(format!("http://{}", trap.local_addr().unwrap())).unwrap();
    let (note, back) = (asked.clone(), url.clone());
    let app = axum::Router::new()
        .route("/landing", get(async || Html("<link rel=icon href='data:,'><title>Landing</title><p>Landed</p>")))
        .route("/google", get(async move || Html(format!("<link rel=icon href='data:,'><title>Google</title><a id=ok href='{back}/engage/connected?state=state-1&code=good'>Allow</a>"))))
        .fallback(async move |uri: axum::http::Uri| note.lock().unwrap().push(uri.to_string()));
    tokio::spawn(async move { axum::serve(trap, app).await });

    let more = [
        ("TWODB_S3_ENDPOINT", &*storage), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "a"), ("TWODB_S3_SECRET_KEY", "b"),
    ];
    let server = Server::new(settings(folder.path(), port, &more), |k| common::plugins(k).plugin::<Engage>()).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });
    let policy = reqwest::get(format!("{url}/engage")).await.unwrap().headers()["content-security-policy"].to_str().unwrap().to_string();
    assert!(policy.contains(&format!("connect-src 'self' {storage};")) && policy.contains("script-src 'self';") && policy.contains("frame-ancestors 'none'"), "{policy}");

    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let (i, kernel) = (server.identity().clone(), server.kernel().clone());
    let act = async move |Path(what): Path<String>| {
        let mut out = String::new();
        match &*what {
            "later" => i.move_time(std::time::Duration::from_secs(11 * 60)),
            "expired" => world().accounts.iter_mut().filter(|a| a.provider == "imap").take(1).for_each(|a| a.state = "needs_sign_in".into()),
            "block" => world().senders.push(("bad@example.com".into(), Some(true), Some(true))),
            "mail" => world().receive("Zoe New", "It just arrived"),
            "refuse" => world().fail_changes = true,
            "accept" => world().fail_changes = false,
            "fail-all" => world().fail_all = true,
            "fail-saves" => world().fail_saves = true,
            "works" => (world().fail_all, world().fail_saves, world().slow) = (false, false, 0),
            "slow" => world().slow = 1000,
            // Only the next change; what comes after it would overtake it.
            "first-is-slow" => world().slow_once = 1500,
            "long-names" => world().long_names(),
            "clear" => world().clear(),
            "sign-out" => i.move_time(std::time::Duration::from_secs(40 * 24 * 3600)),
            "gone-draft" => world().drafts.clear(),
            "changes" => out = serde_json::to_string(&world().changes).unwrap(),
            "slow-upload" => files.lock().unwrap().slow = true,
            "phone-sends" => world().sms.iter_mut().filter(|s| s.state == "queued").for_each(|s| s.state = "delivered".into()),
            "phone-fails" => world().sms.iter_mut().filter(|s| s.state == "queued").for_each(|s| (s.state, s.problem) = ("failed".into(), Some("No signal.".into()))),
            "edit-draft" => world().drafts.iter_mut().for_each(|d| (d.html, d.edited_at) = ("<p>Written on the phone</p>".into(), d.edited_at + 1)),
            "engage-off" => kernel.set_plugin_enabled("engage", false).await.unwrap(),
            "engage-on" => kernel.set_plugin_enabled("engage", true).await.unwrap(),
            "asked" => out = asked.lock().unwrap().join("\n"),
            "calls" => write!(out, "{}", world().calls).unwrap(),
            "saves" => write!(out, "{}", world().saves).unwrap(),
            "state" => {
                let mut w = world();
                w.time_passes();
                let files = files.lock().unwrap();
                let sent: Vec<_> = w.draft_files.iter().map(|f| {
                    let stored = f.file.and_then(|id| files.all.iter().find(|(k, _)| k.ends_with(&id.to_string())).map(|(_, b)| b.len()));
                    serde_json::json!({ "name": f.name, "stored": stored, "copy": f.copy_of, "content_id": f.content_id })
                }).collect();
                out = serde_json::json!({
                    "drafts": w.drafts, "files": sent, "images": w.images, "unsubscribed": w.unsubscribed.len(), "senders": w.senders, "saved_events": w.saved_events, "events": w.events,
                    "rules": w.rules, "rules_run": w.rules_run.len(), "sms": w.sms.iter().filter(|s| s.direction == "out").collect::<Vec<_>>(), "views": w.calendar_views, "accounts": w.accounts,
                    "preference": w.preference, "labels": w.labels, "contacts": w.contacts.iter().take(6).collect::<Vec<_>>(), "calendars": w.calendars,
                }).to_string();
            }
            _ => panic!("{what}"),
        }
        out
    };
    let helper = axum::Router::new().route("/{what}", post(act));
    tokio::spawn(async move { axum::serve(control, helper).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR")))
        .env("URL_START", &url)
        .env("CONTROL", format!("http://127.0.0.1:{control_port}/"))
        .env("TRAP", TRAP.get().unwrap())
        .env("FOLDER", profile.path())
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}
