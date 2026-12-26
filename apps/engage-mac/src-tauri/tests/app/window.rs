//! The real app in a real window, driven by `test/window.mjs`: `ENGAGE_APP=<program> TAURI_DRIVER=<program>`, with a display. With
//! `XDOTOOL=<program>` also its menu.
use crate::{*, files::{Whole, plain, with_files}};
use std::{fs, os::unix::fs::PermissionsExt, path::Path, process::Stdio};
use tokio::{io::{AsyncBufReadExt, BufReader}, time::timeout};

#[tokio::test(flavor = "multi_thread")]
async fn in_a_window() {
    let Ok(app) = std::env::var("ENGAGE_APP") else { return eprintln!("skipped: ENGAGE_APP is not set") };
    let Some(w) = Whole::start().await else { return };
    let mut hand = w.dovecot.hand().await;
    hand.put("INBOX", "", 1, &with_files("garden")).await;
    hand.put("INBOX", "\\Seen", 2, &plain("lunch", "Carla <carla@else.example>", "Lunch", "Tomorrow at the harbour?")).await;
    let home = tempfile::tempdir().unwrap();
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/window.mjs");
    let mut node = tokio::process::Command::new("node")
        .arg(script).env("ENGAGE_APP", app).env("SERVER", &w.hub.url).env("HOME", home.path()).env("IMAP", w.dovecot.tls.to_string()).env("SMTP", w.smtp.port.to_string())
        .env_remove("XDG_DATA_HOME").env_remove("XDG_CONFIG_HOME").env_remove("XDG_CACHE_HOME").env_remove("XDG_DOWNLOAD_DIR").stdout(Stdio::piped()).stdin(Stdio::piped()).kill_on_drop(true).spawn().unwrap();
    let mut lines = BufReader::new(node.stdout.take().unwrap()).lines();
    let mut to = node.stdin.take().unwrap();
    while let Some(l) = timeout(Duration::from_secs(120), lines.next_line()).await.expect("the script hangs").unwrap() {
        println!("{l}");
        let mut answer = "done".to_string();
        match l.split(' ').collect::<Vec<_>>()[..] {
            ["do", "allow", code] => w.hub.allow(code).await,
            ["do", "network", on] => w.hub.net.set(on == "on"),
            ["do", "arrive", subject] => hand.arrive("INBOX", &plain(subject, "Bruno Silva <bruno@else.example>", subject, "Peas as well")).await,
            ["do", "sent"] => answer = serde_json::to_string(&w.smtp.mails().iter().map(|m| String::from_utf8_lossy(m).into_owned()).collect::<Vec<_>>()).unwrap(),
            _ => continue,
        }
        to.write_all(format!("{answer}\n").as_bytes()).await.unwrap();
    }
    assert!(node.wait().await.unwrap().success());
    let data = home.path().join(".local/share/io.twodb.engage");
    // What the app keeps can only be read by this user, and it has signed out.
    let secrets = data.join("secrets");
    assert_eq!(fs::metadata(&secrets).unwrap().permissions().mode() & 0o77, 0);
    assert_eq!(fs::read_dir(&secrets).unwrap().flatten().map(|f| f.file_name()).collect::<Vec<_>>(), Vec::<std::ffi::OsString>::new());
    assert_eq!(fs::read(home.path().join("Downloads/seeds.txt")).unwrap(), b"tomatoes and beans");
}
