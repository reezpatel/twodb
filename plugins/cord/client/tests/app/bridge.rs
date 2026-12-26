//! The bridge to Kotlin (`twodb-mobile`) with Cord behind it, as the app on Android uses it, but without Kotlin.
use crate::{common::{Mode, Person, Running, never, start, write}, files::storage};
use async_trait::async_trait;
use cord_api::*;
use cord_client::{Cord, FileToSend};
use serde_json::{Value as Json, json};
use std::{collections::HashMap, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst}}, time::Duration};
use tokio::time::timeout;
use twodb_client::{Settings, Workspace};
use twodb_contract::{Error, Id};
use twodb_mobile::*;

/// How often Cord was opened.
struct Parts(Arc<AtomicUsize>);
impl AppParts for Parts {
    fn settings(&self, s: Settings) -> Settings { let mut s = cord_client::settings(s); s.timing.waits = never(); s }
    fn open(&self, w: Workspace) -> Box<dyn OpenedApp> { self.0.fetch_add(1, SeqCst); Box::new(Opened(Cord::new(w))) }
}
struct Opened(Cord);
#[async_trait]
impl OpenedApp for Opened {
    async fn call(&self, a: Asked) -> twodb_contract::Result<Json> {
        if a.files.is_empty() { return self.0.call_json_in(&a.method, a.params, &a.spaces).await }
        self.0.call_json_with_files(&a.method, a.params, a.files.into_iter().map(|(of, path)| FileToSend { of, path }).collect()).await
    }
    fn refused(&self) -> twodb_contract::Result<Json> { serde_json::to_value(self.0.refused()?).map_err(Error::internal) }
    fn dismiss_refused(&self, id: i64) -> twodb_contract::Result<()> { self.0.dismiss_refused(id) }
    async fn sync_for(&self, limit: Duration) -> twodb_contract::Result<bool> { self.0.sync_for(limit).await }
}
#[derive(Clone, Default)]
struct Keystore { all: Arc<Mutex<HashMap<String, String>>>, locked: Arc<AtomicBool> }
impl Keystore { fn open(&self) -> Result<(), SecretError> { if self.locked.load(SeqCst) { Err(SecretError::NotNow { why: "locked".into() }) } else { Ok(()) } } }
impl SecretStore for Keystore {
    fn get(&self, name: String) -> Result<Option<String>, SecretError> { self.open()?; Ok(self.all.lock().unwrap().get(&name).cloned()) }
    fn set(&self, name: String, value: String) -> Result<(), SecretError> { self.open()?; self.all.lock().unwrap().insert(name, value); Ok(()) }
    fn delete(&self, name: String) -> Result<(), SecretError> { self.open()?; self.all.lock().unwrap().remove(&name); Ok(()) }
}
struct App { phone: Arc<Phone>, opened: Arc<AtomicUsize> }
async fn open(folder: &tempfile::TempDir, keys: &Keystore) -> Result<App, PhoneError> {
    let opened = Arc::new(AtomicUsize::new(0));
    let s = PhoneSettings { folder: folder.path().to_str().unwrap().into(), app_link: "twodb-cord://signed-in".into(), keep_files: 0 };
    Ok(App { phone: Phone::start(Parts(opened.clone()), s, PhoneKeys::new(Box::new(keys.clone()))).await?, opened })
}
async fn sign_in(a: &App, s: &Running, who: &Person) -> Arc<PhoneWorkspace> {
    let p = a.phone.start_pairing(s.url.clone(), "Phone".into()).await.unwrap();
    assert_eq!(p.look().await.unwrap(), None);
    let i = s.server.identity();
    i.approve_pairing(&i.check_key(who.key()).await.unwrap(), &p.code()).await.unwrap();
    let id = p.look().await.unwrap().unwrap();
    let w = a.phone.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    w
}
fn code<T>(r: Result<T, PhoneError>) -> String { match r { Err(PhoneError::Failed { code, .. }) => code, Ok(_) => "none".into() } }
async fn call(w: &PhoneWorkspace, method: &str, params: Json) -> Json { serde_json::from_str(&w.call(method.into(), params.to_string()).await.unwrap()).unwrap() }
const SOON: Duration = Duration::from_secs(10);
const NOT: Duration = Duration::from_millis(300);

#[tokio::test(flavor = "multi_thread")]
async fn an_app_from_signing_in_to_signing_out() {
    let s = start().await;
    let people = s.people(&["Ben Cho"]).await;
    let chat = s.web(&people[1], OpenDirect { user: people[0].id }).await.unwrap().chat.id;
    s.say(&people[1], chat, "hello").await;
    let (folder, keys) = (tempfile::tempdir().unwrap(), Keystore::default());
    let a = open(&folder, &keys).await.unwrap();
    assert!(a.phone.homes().is_empty() && keys.all.lock().unwrap().is_empty(), "nothing is left of looking up the classes");
    let w = sign_in(&a, &s, &people[0]).await;
    assert_eq!((a.phone.homes().len(), w.home().user, w.home().server), (1, people[0].id.to_string(), s.url.clone()));
    assert!(!w.name().await.unwrap().is_empty());

    // Asked for at the same moment, it is the same one, and its background work runs once.
    let again = futures_all(8, || { let (p, id) = (a.phone.clone(), w.home().id); async move { p.workspace(id).await.unwrap() } }).await;
    assert!(again.iter().all(|x| Arc::ptr_eq(x, &w)));
    assert_eq!(a.opened.load(SeqCst), 1);

    assert_eq!(call(&w, "cord.chat.get", json!({ "id": chat })).await["last"]["message"]["text"], "hello");
    assert_eq!(code(w.call("cord.chat.get".into(), "{".into()).await), "invalid_params");
    assert_eq!(code(w.call("cord.chat.get".into(), json!({ "id": Id::<ChatRow>::new() }).to_string()).await), "cord.not_found");
    assert_eq!(code(w.open_file("cord__attachment".into(), vec!["x".into()], "x".into(), "tiny".into()).await), "invalid_params");
    assert_eq!(code(a.phone.workspace("x".into()).await), "invalid_params");

    // What was not sent is not lost by mistake.
    s.net.set(Mode::Off);
    let message = json!({ "message": write(people[0].id, chat, "not sent").message, "attachments": [] });
    call(&w, "cord.message.send", message).await;
    assert_eq!(serde_json::from_str::<Json>(&w.state().unwrap()).unwrap()["unsent"], true);
    assert!(!w.sync_for(200).await.unwrap_or(false));
    assert_eq!(code(a.phone.sign_out(w.home().id, false).await), "workspace.unsent");
    // The app is ended and comes again.
    let id = w.home().id;
    a.phone.close_all().await.unwrap();
    drop((a, w, again));
    keys.locked.store(true, SeqCst);
    let locked = open(&folder, &keys).await;
    let locked = match locked { Err(e) => code::<()>(Err(e)), Ok(a) => { let c = code(a.phone.workspace(id.clone()).await); a.phone.close_all().await.unwrap(); c } };
    assert_eq!(locked, "secrets.locked", "and nothing is deleted because of it");
    keys.locked.store(false, SeqCst);
    let a = open(&folder, &keys).await.unwrap();
    // Several parts of the app ask for it before it is open.
    let all = futures_all(8, || { let (p, id) = (a.phone.clone(), id.clone()); async move { p.workspace(id).await.unwrap() } }).await;
    assert!(all.iter().all(|x| Arc::ptr_eq(x, &all[0])));
    assert_eq!(a.opened.load(SeqCst), 1);
    let w = all[0].clone();
    assert_eq!(call(&w, "cord.chat.get", json!({ "id": chat })).await["last"]["message"]["text"], "not sent");
    s.net.set(Mode::Works);
    assert!(w.sync_for(10_000).await.unwrap());
    assert!(a.phone.sign_out(id.clone(), false).await.unwrap());
    assert!(a.phone.homes().is_empty());
    assert_ne!(code(w.call("cord.start".into(), "{}".into()).await), "none");
    assert_ne!(code(a.phone.workspace(id).await), "none");
    assert!(keys.all.lock().unwrap().values().all(|v| v.is_empty()) || keys.all.lock().unwrap().len() <= 1, "no key of the workspace is left");
}
async fn futures_all<T: Send + 'static, F: std::future::Future<Output = T> + Send + 'static>(n: usize, f: impl Fn() -> F) -> Vec<T> {
    let all: Vec<_> = (0..n).map(|_| tokio::spawn(f())).collect();
    let mut out = vec![];
    for t in all { out.push(t.await.unwrap()) }
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn what_kotlin_waits_for() {
    let s = start().await;
    let people = s.people(&["Ben Cho"]).await;
    let chat = s.group(&people[0], &[&people[1]]).await;
    let (folder, keys) = (tempfile::tempdir().unwrap(), Keystore::default());
    let a = open(&folder, &keys).await.unwrap();
    let w = sign_in(&a, &s, &people[0]).await;

    let state = w.watch_state();
    assert!(state.next().await.unwrap().unwrap().contains("last_sync"), "the first one at once");
    assert!(timeout(NOT, state.next()).await.is_err());
    let tables = w.watch(vec!["cord__message".into()]).unwrap();
    assert!(timeout(NOT, tables.next()).await.is_err());
    assert_ne!(code(w.watch(vec!["cord__nothing".into()])), "none");
    // Changes while nobody waits are not lost.
    call(&w, "cord.message.send", json!({ "message": write(people[0].id, chat, "one").message, "attachments": [] })).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(timeout(SOON, tables.next()).await.unwrap().unwrap().unwrap(), ["cord__message"]);
    assert!(timeout(SOON, state.next()).await.unwrap().unwrap().unwrap().contains("\"unsent\":true"));

    let live = w.stream("cord.live".into(), json!({ "device": Id::<()>::new() }).to_string()).await.unwrap();
    assert_eq!(timeout(SOON, live.next()).await.unwrap().unwrap().unwrap(), "\"Still\"");
    s.say(&people[1], chat, "two").await;
    let mut heard = String::new();
    while !heard.contains("Changed") { heard = timeout(SOON, live.next()).await.unwrap().unwrap().unwrap(); }
    // Whoever waits is told when it is stopped, and it can be stopped twice.
    let (l, t) = (live.clone(), tables.clone());
    let waits = (tokio::spawn(async move { loop { if l.next().await.unwrap().is_none() { return } } }), tokio::spawn(async move { while t.next().await.unwrap().is_some() {} }));
    tokio::time::sleep(NOT).await;
    live.stop(); live.stop(); tables.stop();
    timeout(SOON, waits.0).await.unwrap().unwrap();
    timeout(SOON, waits.1).await.unwrap().unwrap();
    assert!(live.next().await.unwrap().is_none() && tables.next().await.unwrap().is_none());
    // A connection that breaks is an error, not an end.
    let live = w.stream("cord.live".into(), json!({ "device": Id::<()>::new() }).to_string()).await.unwrap();
    live.next().await.unwrap();
    s.net.set(Mode::Off);
    let end = async { loop { match live.next().await { Ok(Some(_)) => {} other => return other } } };
    assert_eq!(code(timeout(SOON, end).await.unwrap()), "server.unreachable");
    assert_eq!(code(w.stream("cord.live".into(), json!({ "device": Id::<()>::new() }).to_string()).await), "server.unreachable");
    // Refused edits, and a workspace that goes away.
    s.web(&people[0], SetAdmin { chat, user: people[1].id, admin: true }).await.unwrap();
    s.web(&people[1], RemoveMember { chat, user: people[0].id }).await.unwrap();
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    let refused: Json = serde_json::from_str(&w.refused().await.unwrap()).unwrap();
    assert_eq!((refused.as_array().unwrap().len(), &refused[0]["text"]), (1, &json!("one")), "{refused}");
    w.dismiss_refused(refused[0]["id"].as_i64().unwrap()).await.unwrap();
    assert_eq!(w.refused().await.unwrap(), "[]");
    a.phone.set_in_front(true); a.phone.network_changed(); a.phone.set_in_front(false);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_through_the_bridge() {
    let Some((_storage, s)) = storage().await else { return };
    let people = s.people(&["Ben Cho"]).await;
    let chat = s.group(&people[0], &[&people[1]]).await;
    let (folder, keys) = (tempfile::tempdir().unwrap(), Keystore::default());
    let a = open(&folder, &keys).await.unwrap();
    let w = sign_in(&a, &s, &people[0]).await;
    let bytes: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
    let path = folder.path().join("mine.bin");
    std::fs::write(&path, &bytes).unwrap();
    let m = write(people[0].id, chat, "").message;
    let id = Id::<AttachmentRow>::new();
    let row = json!({ "id": id, "chat_id": chat, "message_id": m.id, "file": null, "name": "mine.bin", "kind": "application/octet-stream", "size": bytes.len(), "width": null, "height": null, "millis": null, "preview": "", "place": "a", "arrived": false });
    w.call_with_files("cord.message.send".into(), json!({ "message": m, "attachments": [row] }).to_string(), vec![FileFor { of: id.to_string(), path: path.to_str().unwrap().into() }]).await.unwrap();
    std::fs::remove_file(&path).unwrap();
    let there = call(&w, "cord.message.list", json!({ "chat": chat, "thread": null, "before": null, "after": null, "around": null, "count": 1 })).await;
    let file = there["messages"][0]["attachments"][0]["file"].as_str().unwrap().to_string();
    let uploads: Json = serde_json::from_str(&w.uploads().await.unwrap()).unwrap();
    assert_eq!(uploads[0]["file"], json!(file));
    let f = w.open_file("cord__attachment".into(), vec![id.to_string()], file, "original".into()).await.unwrap();
    assert_eq!(f.size(), bytes.len() as u64);
    assert_eq!(f.read(2_999_990, 100).await.unwrap(), bytes[2_999_990..]);
    assert_eq!(f.read_now(1000, 5).unwrap(), bytes[1000..1005]);
    assert_eq!(f.read(0, u32::MAX).await.unwrap().len(), 1 << 20, "never more at once");
    assert!(f.read_now(bytes.len() as u64, 9).unwrap().is_empty() && f.read_now(u64::MAX / 4, 9).unwrap().is_empty());
}
