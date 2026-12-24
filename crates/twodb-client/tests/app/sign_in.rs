use crate::common::{shop_api::*, *};
use reqwest::{Client as Http, header};
use serde_json::{Value, json};
use twodb_contract::Row;
use webauthn_authenticator_rs::{WebauthnAuthenticator, softpasskey::SoftPasskey};
use webauthn_rs_proto::{CreationChallengeResponse, RequestChallengeResponse};

/// The page in the browser of the system, with a passkey made in software.
struct Browser {
    url: String,
    cookie: String,
}
struct Key {
    token: SoftPasskey,
    id: Value,
    user: Value,
}
impl Browser {
    /// Opens the address that the app gave us, as the page does.
    async fn open(link: &str) -> Browser {
        let link = reqwest::Url::parse(link).unwrap();
        let asked: serde_json::Map<String, Value> = link.query_pairs().map(|(k, v)| (k.into(), v.into())).collect();
        assert_eq!(link.path(), "/sign-in");
        let mut b = Browser { url: link.origin().ascii_serialization(), cookie: String::new() };
        let r = b.request("begin", asked.into()).await;
        b.cookie = r.headers()[header::SET_COOKIE].to_str().unwrap().split(';').next().unwrap().into();
        b
    }
    async fn request(&self, path: &str, body: Value) -> reqwest::Response {
        let r = Http::new().post(format!("{}/api/auth/{path}", self.url)).header(header::COOKIE, &self.cookie).header(header::ORIGIN, &self.url);
        let r = r.header(header::CONTENT_TYPE, "application/json").body(body.to_string()).send().await.unwrap();
        assert!(r.status().is_success(), "{path}: {}", r.text().await.unwrap());
        r
    }
    async fn send(&self, path: &str, body: Value) -> Value {
        serde_json::from_str(&self.request(path, body).await.text().await.unwrap()).unwrap()
    }
    async fn register(&self, name: &str) -> Key {
        let mut key = Key { token: SoftPasskey::new(true), id: Value::Null, user: Value::Null };
        let mut ask = self.send("passkey/create", json!({ "name": name })).await;
        ask["publicKey"]["authenticatorSelection"]["requireResidentKey"] = json!(false);
        key.user = ask["publicKey"]["user"]["id"].clone();
        let ask: CreationChallengeResponse = serde_json::from_value(ask).unwrap();
        let answer = key.token.do_registration(self.url.parse().unwrap(), ask).unwrap();
        key.id = json!(answer.id);
        self.send("passkey/created", json!(answer)).await;
        key
    }
    async fn use_key(&self, key: &mut Key) {
        let mut ask = self.send("passkey/ask", json!({})).await;
        ask["publicKey"]["allowCredentials"] = json!([{ "type": "public-key", "id": key.id }]);
        let ask: RequestChallengeResponse = serde_json::from_value(ask).unwrap();
        let mut answer = json!(key.token.do_authentication(self.url.parse().unwrap(), ask).unwrap());
        answer["response"]["userHandle"] = key.user.clone();
        self.send("passkey/check", answer).await;
    }
    /// The address that opens the app.
    async fn finish(&self) -> String {
        let r = Http::new().get(format!("{}/api/auth/state", self.url)).header(header::COOKIE, &self.cookie).send().await.unwrap();
        let state: Value = serde_json::from_str(&r.text().await.unwrap()).unwrap();
        let all: Vec<_> = state["user"]["workspaces"].as_array().unwrap().iter().map(|w| w["id"].clone()).collect();
        self.send("finish", json!({ "workspaces": all })).await["open"].as_str().unwrap().into()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn through_the_browser() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let link = c.start_sign_in(&s.url, "Asha's phone & more").await.unwrap();
    let b = Browser::open(&link).await;
    let mut key = b.register("Asha").await;
    let back = b.finish().await;

    // Links that are not ours do not stop the real one.
    let state = back.split("state=").nth(1).unwrap();
    for wrong in ["", "twodb://signed-in", &back.replace(state, "x"), &back.replace("signed-in", "other"), "twodb://signed-in?code=a&state="] {
        assert_eq!(c.finish_sign_in(wrong).await.unwrap_err().code, "sign_in.ended", "{wrong}");
    }
    // The system ended the app while the browser was in front.
    c.close();
    let c = p.open().await;
    let me = c.finish_sign_in(&back).await.unwrap();
    assert_eq!((&*me.name, me.super_admin, me.homes.len(), me.open), ("Asha", false, 1, Some(me.homes[0])));
    assert_eq!(c.finish_sign_in(&back).await.unwrap_err().code, "sign_in.ended", "only once");
    let w = c.workspace(me.homes[0]).await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!((w.home().user, &w.home().server), (me.user, &s.url));
    // Just signed in, so the session works. Afterwards not any more.
    let account = w.call_json("kernel.account", json!({})).await.unwrap();
    assert_eq!((&account["devices"][0]["name"], account["devices"].as_array().unwrap().len()), (&json!("Asha's phone & more"), 1));
    assert_eq!(w.call(OnlyAdmins).await.unwrap_err().code, "forbidden");
    add(&w, "not sent yet");

    // Signing in again on the same device: it stays the same device, and nothing is lost.
    w.sync_now().await.unwrap();
    s.net.set(Mode::Off);
    add(&w, "offline");
    s.net.set(Mode::Works);
    let before = p.secrets.get(&format!("twodb.{}.key", w.home().id)).unwrap();
    let b = Browser::open(&c.start_sign_in(&s.url, "Asha's phone").await.unwrap()).await;
    b.use_key(&mut key).await;
    let again = c.finish_sign_in(&b.finish().await).await.unwrap();
    assert_eq!(again.homes, me.homes);
    assert_ne!(p.secrets.get(&format!("twodb.{}.key", w.home().id)).unwrap(), before);
    w.sync_now().await.unwrap();
    assert_eq!(titles(&w), ["not sent yet", "offline"]);
    let account = w.call_json("kernel.account", json!({})).await.unwrap();
    assert_eq!(account["devices"].as_array().unwrap().len(), 1);
    assert_eq!(c.homes().len(), 1);
    // Nothing secret is in the file, and the sign-in is over.
    let homes = std::fs::read_to_string(p.folder.path().join("homes.json")).unwrap();
    assert!(!homes.contains("tdb_") && p.secrets.get("twodb.signing_in").unwrap().is_none());
}

/// The server has ended the old key, but the app does not know the new one yet: nothing may be deleted.
#[tokio::test(flavor = "multi_thread")]
async fn syncing_while_signing_in_again() {
    let s = start().await;
    let mut p = Phone::new();
    p.waits.in_front = std::time::Duration::from_millis(1);
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    let mut key = b.register("Asha").await;
    let me = c.finish_sign_in(&b.finish().await).await.unwrap();
    let w = c.workspace(me.homes[0]).await.unwrap();
    w.sync_now().await.unwrap();
    let row = add(&w, "a");
    for n in 0..10 {
        let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
        b.use_key(&mut key).await;
        let link = b.finish().await;
        w.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 1)).unwrap();
        c.finish_sign_in(&link).await.unwrap();
        w.sync_now().await.unwrap_or_else(|e| panic!("{n}: {e}"));
    }
    assert_eq!(w.read(|r| r.all(ItemRow::query())).unwrap()[0].quantity, 10);
}

#[tokio::test(flavor = "multi_thread")]
async fn too_late() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.register("Asha").await;
    let back = b.finish().await;
    p.ahead.store(11 * 60 * 1000, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(c.finish_sign_in(&back).await.unwrap_err().code, "sign_in.ended");
    assert_eq!(c.start_sign_in("http://twodb.example.com", "x").await.unwrap_err().code, "address.insecure");
}

#[tokio::test(flavor = "multi_thread")]
async fn pairing() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let pair = c.start_pairing(&s.url, "Tablet").await.unwrap();
    assert_eq!(c.finish_pairing(&pair).await, Ok(None));
    let i = s.server.identity();
    let access = i.check_key(&s.key).await.unwrap();
    assert_eq!(i.preview_pairing(&access, &pair.code).await.unwrap(), "Tablet");
    i.approve_pairing(&access, &pair.code).await.unwrap();
    // Asking again after it worked gives the same, although the server gives the key only once.
    let id = c.finish_pairing(&pair).await.unwrap().unwrap();
    assert_eq!(c.finish_pairing(&pair).await, Ok(Some(id)));
    let w = c.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!(w.home().user, s.user());

    let other = c.start_pairing(&s.url, "Tablet").await.unwrap();
    s.net.set(Mode::Off);
    assert_eq!(c.finish_pairing(&other).await.unwrap_err().code, "server.unreachable");
}

/// The server has ended the old key and sent new ones, but the reply was lost. That must not look as if the
/// access was taken away, or the unsent edits would be deleted.
#[tokio::test(flavor = "multi_thread")]
async fn signing_in_again_with_a_lost_reply() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    let mut key = b.register("Asha").await;
    let me = c.finish_sign_in(&b.finish().await).await.unwrap();
    let w = c.workspace(me.homes[0]).await.unwrap();
    w.sync_now().await.unwrap();
    // Somebody else uses the same app, and their sign-in ends well.
    let ben = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    let mut ben_key = ben.register("Ben").await;
    c.finish_sign_in(&ben.finish().await).await.unwrap();

    c.close();
    let mut homes: Value = serde_json::from_slice(&std::fs::read(p.folder.path().join("homes.json")).unwrap()).unwrap();
    homes["devices"].as_array_mut().unwrap().retain(|d| d["user"] == json!(me.user));
    std::fs::write(p.folder.path().join("homes.json"), homes.to_string()).unwrap();
    let c = p.open().await;
    let w = c.workspace(w.home().id).await.unwrap();
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.use_key(&mut key).await;
    let link = b.finish().await;
    s.net.set(Mode::NoReply);
    add(&w, "offline");
    assert_eq!(c.finish_sign_in(&link).await.unwrap_err().code, "server.unreachable");
    s.net.set(Mode::Works);
    for _ in 0..2 {
        assert_eq!(w.sync_now().await.unwrap_err().code, "key.missing");
        assert_eq!((titles(&w), c.homes().len()), (vec!["offline".to_string()], 2));
        // The same link does not work twice, and that is no reason to delete anything either.
        assert!(c.finish_sign_in(&link).await.is_err());
    }
    // Nor is it when the other one signs in.
    let ben = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    ben.use_key(&mut ben_key).await;
    c.finish_sign_in(&ben.finish().await).await.unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "key.missing");
    // Also after a restart.
    c.close();
    let c = p.open().await;
    let w = c.workspace(w.home().id).await.unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "key.missing");

    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.use_key(&mut key).await;
    c.finish_sign_in(&b.finish().await).await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!((titles(&w), w.state().unsent), (vec!["offline".to_string()], false));

    // Afterwards, taking the access away works as always.
    w.call_json("kernel.sign_out", json!({})).await.unwrap();
    w.sync_now().await.unwrap_err();
    assert_eq!(c.homes().len(), 1);
}

/// The request never arrived, so the old key still works, and later the access is taken away.
#[tokio::test(flavor = "multi_thread")]
async fn signing_in_again_without_a_network() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    let mut key = b.register("Asha").await;
    let me = c.finish_sign_in(&b.finish().await).await.unwrap();
    let w = c.workspace(me.homes[0]).await.unwrap();
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.use_key(&mut key).await;
    let link = b.finish().await;
    s.net.set(Mode::Off);
    assert_eq!(c.finish_sign_in(&link).await.unwrap_err().code, "server.unreachable");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    w.call_json("kernel.sign_out", json!({})).await.unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "workspace.closed");
    assert!(c.homes().is_empty());
}

/// The server clearly says no, so the old key is still the right one. If it is taken away next, before any other
/// sync, the copy goes as always.
#[tokio::test(flavor = "multi_thread")]
async fn signing_in_again_is_refused() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.register("Asha").await;
    let me = c.finish_sign_in(&b.finish().await).await.unwrap();
    let w = c.workspace(me.homes[0]).await.unwrap();
    w.sync_now().await.unwrap();
    let address = reqwest::Url::parse(&c.start_sign_in(&s.url, "Phone").await.unwrap()).unwrap();
    let state = address.query_pairs().find(|p| p.0 == "state").unwrap().1.into_owned();
    let e = c.finish_sign_in(&format!("twodb://signed-in?code=wrong&state={state}")).await.unwrap_err();
    assert!(!["server.unreachable", "server.failed", "sign_in.ended"].contains(&&*e.code), "{e:?}");
    w.call_json("kernel.sign_out", json!({})).await.unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "workspace.closed");
    assert!(c.homes().is_empty());
}

/// While somebody signs in, nobody knows who it will be. Afterwards, the others on this device are as before.
#[tokio::test(flavor = "multi_thread")]
async fn signing_in_again_does_not_touch_the_others() {
    let s = start().await;
    let p = Phone::new();
    let c = p.open().await;
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    let mut key = b.register("Asha").await;
    c.finish_sign_in(&b.finish().await).await.unwrap();
    let ben = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    ben.register("Ben").await;
    let ben = c.finish_sign_in(&ben.finish().await).await.unwrap();
    let w = c.workspace(ben.homes[0]).await.unwrap();
    w.sync_now().await.unwrap();
    let b = Browser::open(&c.start_sign_in(&s.url, "Phone").await.unwrap()).await;
    b.use_key(&mut key).await;
    c.finish_sign_in(&b.finish().await).await.unwrap();
    // No sync in between: the first thing it hears is that the access is gone.
    let old = p.secrets.get(&format!("twodb.{}.key", w.home().id)).unwrap().unwrap();
    let body = r#"{"jsonrpc":"2.0","id":1,"method":"kernel.sign_out","params":{}}"#;
    Http::new().post(format!("{}/api/rpc", s.url)).bearer_auth(old).body(body).send().await.unwrap().error_for_status().unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "workspace.closed");
    assert_eq!(c.homes().len(), 1);
}
