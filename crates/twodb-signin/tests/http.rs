//! Everything the page and the apps send, over HTTP, with a passkey made in software.
mod common;
use common::{Server, challenge, server};
use reqwest::{Client, Method, Response, header, redirect::Policy};
use serde_json::{Value, json};
use twodb_identity::{Identity, Ticket};
use twodb_signin::{Provider, Settings, SignInPage};
use webauthn_authenticator_rs::{WebauthnAuthenticator, softpasskey::SoftPasskey};
use webauthn_rs::prelude::{CreationChallengeResponse, RequestChallengeResponse, Url};

const VERIFIER: &str = "a secret of the app";

/// A browser that keeps its cookie.
struct Browser<'a> {
    s: &'a Server,
    http: Client,
    cookie: String,
}
impl<'a> Browser<'a> {
    async fn open(s: &'a Server) -> Self {
        Self::open_with(s, &format!("?app=twodb://signed-in&state=xyz&name=Phone&challenge={}", challenge(VERIFIER))).await
    }
    async fn open_with(s: &'a Server, query: &str) -> Self {
        let http = Client::builder().redirect(Policy::none()).build().unwrap();
        let r = http.get(format!("{}/auth/sign-in{query}", s.url)).send().await.unwrap();
        assert_eq!(r.status(), 200, "{}", r.text().await.unwrap());
        let cookie = r.headers()[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Lax"));
        let cookie = cookie.split(';').next().unwrap().to_string();
        Browser { s, http, cookie }
    }
    async fn raw(&self, method: Method, path: &str, body: Option<Value>, origin: &str) -> Response {
        let r = self.http.request(method, format!("{}/auth/{path}", self.s.url)).header(header::COOKIE, &self.cookie).header(header::ORIGIN, origin);
        let r = match body {
            Some(b) => r.header(header::CONTENT_TYPE, "application/json").body(b.to_string()),
            None => r,
        };
        r.send().await.unwrap()
    }
    async fn send(&self, path: &str, body: Value) -> Result<Value, String> {
        read(self.raw(Method::POST, path, Some(body), &self.s.url).await).await
    }
    async fn state(&self) -> Value {
        read(self.raw(Method::GET, "state", None, "").await).await.unwrap()
    }
    /// Through the login provider and back.
    async fn provider(&self) -> Option<String> {
        let to = self.send("provider/fake", json!({})).await.unwrap()["open"].as_str().unwrap().to_string();
        let back = self.http.get(to).send().await.unwrap().headers()[header::LOCATION].to_str().unwrap().to_string();
        self.come_back(&back).await
    }
    /// The error the page shows.
    async fn come_back(&self, to: &str) -> Option<String> {
        let r = self.http.get(to).header(header::COOKIE, &self.cookie).send().await.unwrap();
        assert_eq!(r.headers()[header::LOCATION], "/auth/continue");
        self.state().await["message"]["code"].as_str().map(String::from)
    }
    async fn create_passkey(&self, key: &mut Key, name: &str) -> Result<Value, String> {
        let mut ask = self.send("passkey/create", json!({ "name": name })).await?;
        let select = &mut ask["publicKey"]["authenticatorSelection"];
        assert_eq!((&select["residentKey"], &select["requireResidentKey"], &select["userVerification"]), (&json!("required"), &json!(true), &json!("required")));
        select["requireResidentKey"] = json!(false); // the software one has no such setting
        key.user = ask["publicKey"]["user"]["id"].clone();
        let ask: CreationChallengeResponse = serde_json::from_value(ask).unwrap();
        let answer = key.token.do_registration(Url::parse(&self.s.url).unwrap(), ask).unwrap();
        key.id = json!(answer.id);
        self.send("passkey/created", json!(answer)).await
    }
    async fn answer(&self, key: &mut Key) -> Value {
        let mut ask = self.send("passkey/ask", json!({})).await.unwrap();
        ask["publicKey"]["allowCredentials"] = json!([{ "type": "public-key", "id": key.id }]);
        let ask: RequestChallengeResponse = serde_json::from_value(ask).unwrap();
        let mut answer = json!(key.token.do_authentication(Url::parse(&self.s.url).unwrap(), ask).unwrap());
        answer["response"]["userHandle"] = key.user.clone();
        answer
    }
    async fn use_passkey(&self, key: &mut Key) -> Result<Value, String> {
        self.send("passkey/check", self.answer(key).await).await
    }
    /// Back to the app: the code in the address.
    async fn finish(&self, workspaces: &[Value]) -> Result<String, String> {
        let to = self.send("finish", json!({ "workspaces": workspaces })).await?["open"].as_str().unwrap().to_string();
        let (start, rest) = to.split_once("?code=").unwrap();
        let (code, state) = rest.split_once("&state=").unwrap();
        assert_eq!((start, state), ("twodb://signed-in", "xyz"));
        Ok(code.into())
    }
}
async fn read(r: Response) -> Result<Value, String> {
    let ok = r.status().is_success();
    let v: Value = serde_json::from_str(&r.text().await.unwrap()).unwrap();
    if ok { Ok(v) } else { Err(v["code"].as_str().unwrap().into()) }
}
struct Key {
    token: SoftPasskey,
    id: Value,
    user: Value,
}
fn key() -> Key {
    Key { token: SoftPasskey::new(true), id: Value::Null, user: Value::Null }
}
/// As an app: without a cookie.
async fn app(s: &Server, path: &str, body: Value) -> Result<Value, String> {
    read(Client::new().post(format!("{}/auth/{path}", s.url)).header(header::CONTENT_TYPE, "application/json").body(body.to_string()).send().await.unwrap()).await
}
async fn setup(i: &Identity) -> Value {
    json!({ "setup": i.setup_code().await.unwrap().unwrap() })
}
/// The first user, with a passkey.
async fn first(s: &Server) -> Key {
    let (b, mut k) = (Browser::open(s).await, key());
    b.send("ticket", setup(&s.identity).await).await.unwrap();
    b.create_passkey(&mut k, "Root").await.unwrap();
    k
}

#[tokio::test]
async fn from_the_first_passkey_to_a_key() {
    let s = server("false").await;
    let (b, mut k) = (Browser::open(&s).await, key());
    assert_eq!(b.state().await["new_server"], true);
    assert_eq!(b.create_passkey(&mut k, "Root").await, Err("setup.needed".into()));
    b.send("ticket", json!({ "setup": "0000" })).await.unwrap();
    assert_eq!(b.create_passkey(&mut k, "Root").await, Err("setup.wrong_code".into()));
    b.send("ticket", setup(&s.identity).await).await.unwrap();
    assert_eq!(b.create_passkey(&mut k, "  ").await, Err("name_invalid".into()));
    assert_eq!(b.send("finish", json!({ "workspaces": [] })).await, Err("session.ended".into()));
    b.create_passkey(&mut k, "Root").await.unwrap();
    let state = b.state().await;
    assert_eq!((&state["user"]["name"], &state["user"]["passkeys"], &state["app"], &state["new_server"]), (&json!("Root"), &json!(1), &json!("Phone"), &json!(false)));
    let home = &state["user"]["workspaces"][0];
    assert_eq!(home["open"], true);

    let code = b.finish(&[home["id"].clone()]).await.unwrap();
    let got = app(&s, "token", json!({ "code": code, "verifier": VERIFIER })).await.unwrap();
    let access = s.identity.check_key(got["keys"][0]["key"].as_str().unwrap()).await.unwrap();
    assert_eq!((json!(access.workspace()), json!(access.user())), (home["id"].clone(), got["user"]["id"].clone()));
    assert_eq!((&got["user"]["super_admin"], &got["open"]), (&json!(true), &home["id"]));
    s.identity.session(got["session"].as_str().unwrap()).await.unwrap();
    // Once only, and only for the app that began.
    assert_eq!(app(&s, "token", json!({ "code": code, "verifier": VERIFIER })).await, Err("code.invalid".into()));
    assert_eq!(b.send("finish", json!({ "workspaces": [] })).await, Err("page.ended".into()));

    let b = Browser::open(&s).await;
    b.use_passkey(&mut k).await.unwrap();
    let code = b.finish(&[home["id"].clone()]).await.unwrap();
    assert_eq!(app(&s, "token", json!({ "code": code, "verifier": "x" })).await, Err("code.invalid".into()));
    assert_eq!(app(&s, "token", json!({ "code": code, "verifier": VERIFIER })).await, Err("code.invalid".into()), "a wrong try ends it");

    // The same device again: its earlier key is replaced.
    let b = Browser::open_with(&s, &format!("?app=twodb://signed-in&state=xyz&challenge={}&device={}", challenge(VERIFIER), got["device"].as_str().unwrap())).await;
    b.use_passkey(&mut k).await.unwrap();
    let code = b.finish(&[home["id"].clone()]).await.unwrap();
    let again = app(&s, "token", json!({ "code": code, "verifier": VERIFIER })).await.unwrap();
    assert_eq!(again["device"], got["device"]);
    assert_eq!(s.identity.check_key(got["keys"][0]["key"].as_str().unwrap()).await.unwrap_err().code, "key.revoked");
}

#[tokio::test]
async fn wrong_passkeys() {
    let s = server("true").await;
    let mut root = first(&s).await;
    let (b, mut ben) = (Browser::open(&s).await, key());
    b.create_passkey(&mut ben, "Ben").await.unwrap();

    let b = Browser::open(&s).await;
    let good = b.answer(&mut root).await;
    let mut bad = good.clone();
    bad["response"]["userHandle"] = ben.user.clone();
    assert_eq!(b.send("passkey/check", bad).await, Err("passkey.refused".into()), "another user");
    assert_eq!(b.send("passkey/check", good.clone()).await, Err("page.ended".into()), "each question has one answer");
    b.send("passkey/ask", json!({})).await.unwrap();
    assert_eq!(b.send("passkey/check", good).await, Err("passkey.refused".into()), "an answer to another question");
    let mut bad = b.answer(&mut root).await;
    bad["response"]["signature"] = b.answer(&mut ben).await["response"]["signature"].clone();
    b.send("passkey/ask", json!({})).await.unwrap();
    assert_eq!(b.send("passkey/check", bad).await, Err("passkey.refused".into()));
    // Somebody signs in while an account is being created.
    let c = Browser::open(&s).await;
    let mut ask = c.send("passkey/create", json!({ "name": "Cleo" })).await.unwrap();
    ask["publicKey"]["authenticatorSelection"]["requireResidentKey"] = json!(false);
    c.use_passkey(&mut ben).await.unwrap();
    let answer = key().token.do_registration(Url::parse(&s.url).unwrap(), serde_json::from_value(ask).unwrap()).unwrap();
    assert_eq!(c.send("passkey/created", json!(answer)).await, Err("page.ended".into()));
    // Those the user has already are named, so that a device does not make a second one.
    let ask = c.send("passkey/create", json!({})).await.unwrap();
    assert_eq!(ask["publicKey"]["excludeCredentials"][0]["id"], ben.id);
    // One that the server does not know.
    let other = server("true").await;
    let mut stranger = first(&other).await;
    assert_eq!(b.use_passkey(&mut stranger).await, Err("passkey.unknown".into()));
    assert!(b.state().await["user"].is_null());
    b.use_passkey(&mut root).await.unwrap();
    assert_eq!(b.state().await["user"]["name"], "Root");
}

#[tokio::test]
async fn with_a_login_provider() {
    let s = server("*@example.com").await;
    let mut root = first(&s).await;
    let b = Browser::open(&s).await;
    assert_eq!(b.provider().await, None);
    assert_eq!((&b.state().await["user"]["name"], &b.state().await["user"]["providers"]), (&json!("Asha"), &json!(["fake"])));
    let asha = s.identity.setup_code().await.unwrap();
    assert_eq!(asha, None);
    // An address that was not checked, or a wrong one.
    s.fake.lock().unwrap().subject = "8".into();
    for (email, wanted) in [(Some(("b@example.com", false)), "registration.closed"), (Some(("b@other.org", true)), "registration.closed"), (None, "registration.closed"), (Some(("asha@example.com", true)), "login.email_in_use")] {
        for in_token in [true, false] {
            let mut f = s.fake.lock().unwrap();
            (f.email, f.in_token) = (email.map(|e| (e.0.into(), e.1)), in_token);
            drop(f);
            assert_eq!(Browser::open(&s).await.provider().await.as_deref(), Some(wanted), "{email:?}");
        }
    }
    s.fake.lock().unwrap().email = Some(("b@example.com".into(), true));
    let b = Browser::open(&s).await;
    assert_eq!(b.provider().await, None, "the address is only in the user info");

    // Add it to an account that is signed in.
    s.fake.lock().unwrap().subject = "9".into();
    let b = Browser::open(&s).await;
    b.use_passkey(&mut root).await.unwrap();
    assert_eq!(b.provider().await, None);
    assert_eq!((&b.state().await["user"]["name"], &b.state().await["user"]["providers"]), (&json!("Root"), &json!(["fake"])));
    let b = Browser::open(&s).await;
    b.provider().await;
    assert_eq!(b.state().await["user"]["name"], "Root");
    s.fake.lock().unwrap().subject = "8".into();
    assert_eq!(b.provider().await.as_deref(), Some("login.taken"));
}

#[tokio::test]
async fn a_wrong_answer_of_the_provider() {
    let s = server("true").await;
    first(&s).await;
    let good = s.fake.lock().unwrap().clone();
    let wrong: [(&str, fn(&mut common::Fake)); 6] = [
        ("nonce", |f| f.nonce = Some("x".into())),
        ("audience", |f| f.audience = "other".into()),
        ("issuer", |f| f.token_issuer = Some("http://localhost:1".into())),
        ("expired", |f| f.expired = true),
        ("signature", |f| f.other_key = true),
        ("no signature", |f| f.none = true),
    ];
    for (what, change) in wrong {
        *s.fake.lock().unwrap() = good.clone();
        change(&mut s.fake.lock().unwrap());
        let b = Browser::open(&s).await;
        assert_eq!(b.provider().await.as_deref(), Some("provider.failed"), "{what}");
        assert!(b.state().await["user"].is_null());
    }
    *s.fake.lock().unwrap() = good;
    // Coming back without having left, with another state, or in another browser.
    let (a, b) = (Browser::open(&s).await, Browser::open(&s).await);
    let to = a.send("provider/fake", json!({})).await.unwrap()["open"].as_str().unwrap().to_string();
    let back = a.http.get(to).send().await.unwrap().headers()[header::LOCATION].to_str().unwrap().to_string();
    assert_eq!(b.come_back(&back).await.as_deref(), Some("page.ended"));
    assert_eq!(a.come_back(&back.replace("state=", "state=x")).await.as_deref(), Some("page.ended"));
    assert_eq!(a.come_back(&back).await.as_deref(), Some("page.ended"), "one try only");
    a.send("provider/fake", json!({})).await.unwrap();
    assert_eq!(a.come_back(&format!("{}/auth/callback/fake?error=access_denied&state=x", s.url)).await.as_deref(), Some("page.ended"));
}

#[tokio::test]
async fn invites_and_recovery() {
    let s = server("false").await;
    let mut root = first(&s).await;
    let b = Browser::open(&s).await;
    b.use_passkey(&mut root).await.unwrap();
    let codes = b.send("recovery-codes", json!({})).await.unwrap()["codes"].clone();
    assert_eq!((codes.as_array().unwrap().len(), &b.state().await["user"]["recovery_codes"]), (8, &json!(8)));
    let home = b.state().await["user"]["workspaces"][0]["id"].clone();
    let code = b.finish(&[home]).await.unwrap();
    let got = app(&s, "token", json!({ "code": code, "verifier": VERIFIER })).await.unwrap();
    let access = s.identity.check_key(got["keys"][0]["key"].as_str().unwrap()).await.unwrap();

    let b = Browser::open(&s).await;
    assert_eq!(b.send("passkey/create", json!({ "name": "Ben" })).await, Err("registration.closed".into()), "before a passkey is made for nothing");
    assert_eq!(b.provider().await.as_deref(), Some("registration.closed"));
    assert!(b.state().await["message"].is_null(), "shown once");
    assert_eq!(b.send("ticket", json!({ "invite": "x" })).await, Err("invite.invalid".into()));
    let invite = s.identity.invite(&access, None).await.unwrap().code;
    b.send("ticket", json!({ "invite": invite })).await.unwrap();
    assert_eq!(b.state().await["invite"], json!({ "workspace": "Root's workspace", "by": "Root" }));
    b.create_passkey(&mut key(), "Ben").await.unwrap();
    let all = b.state().await["user"]["workspaces"].clone();
    assert_eq!((all.as_array().unwrap().len(), &all[1]["name"], &all[1]["open"]), (2, &json!("Root's workspace"), &json!(true)));

    let b = Browser::open(&s).await;
    assert_eq!(b.send("recovery-codes", json!({})).await, Err("page.ended".into()));
    assert_eq!(b.send("recover", json!({ "code": "x" })).await, Err("recovery.invalid".into()));
    b.send("recover", json!({ "code": codes[0] })).await.unwrap();
    // A second passkey, for the same account.
    let mut second = key();
    b.create_passkey(&mut second, "ignored").await.unwrap();
    assert_eq!((&b.state().await["user"]["name"], &b.state().await["user"]["passkeys"]), (&json!("Root"), &json!(2)));
    let b = Browser::open(&s).await;
    b.use_passkey(&mut second).await.unwrap();
    assert_eq!(b.state().await["user"]["name"], "Root");
}

#[tokio::test]
async fn pairing_a_device() {
    let s = server("true").await;
    let code = s.identity.setup_code().await.unwrap().unwrap();
    let login = twodb_identity::Login { provider: "t".into(), subject: "1".into(), name: "Root".into(), verified_email: None, passkey: None };
    let root = s.identity.sign_in(login, Ticket::Setup(code)).await.unwrap();
    let key = s.identity.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0);
    let new = app(&s, "pair", json!({ "name": "Phone" })).await.unwrap();
    let secret = json!({ "secret": new["secret"] });
    assert_eq!(app(&s, "pair/key", secret.clone()).await, Ok(Value::Null));
    s.identity.approve_pairing(&s.identity.check_key(&key.key).await.unwrap(), new["code"].as_str().unwrap()).await.unwrap();
    let got = app(&s, "pair/key", secret.clone()).await.unwrap();
    assert_eq!(json!(s.identity.check_key(got["key"].as_str().unwrap()).await.unwrap().workspace()), got["workspace"]);
    assert_eq!(app(&s, "pair/key", secret).await, Err("pairing.invalid".into()));
}

#[tokio::test]
async fn other_sites_cannot_use_the_page() {
    let s = server("true").await;
    let b = Browser::open(&s).await;
    for origin in ["https://evil.org", "null", ""] {
        let r = b.raw(Method::POST, "passkey/ask", Some(json!({})), origin).await;
        assert_eq!(read(r).await, Err("wrong_origin".into()));
    }
    let url = &s.url;
    let open = |q: String| async move { Client::new().get(format!("{url}/auth/sign-in{q}")).send().await.unwrap() };
    let c = challenge("x");
    for bad in ["https://evil.org", "twodb://signed-in/x", "twodb://signed-in?x=1", ""] {
        assert_eq!(open(format!("?app={bad}&challenge={c}")).await.status(), 400, "{bad}");
    }
    assert_eq!(open("?app=twodb://signed-in".into()).await.status(), 400, "no challenge");
    assert_eq!(open("?app=twodb://signed-in&challenge=short".into()).await.status(), 400);
    let r = open(String::new()).await;
    let policy = r.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
    assert!(policy.contains("default-src 'none'") && policy.contains("frame-ancestors 'none'") && !policy.contains("unsafe"));
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
    let r = b.raw(Method::POST, "ticket", Some(json!({ "setup": "x".repeat(70_000) })), &s.url).await;
    assert_eq!(read(r).await, Err("invalid_params".into()));
    let r = Client::new().get(format!("{}/auth/state", s.url)).send().await.unwrap();
    assert_eq!(read(r).await, Err("page.ended".into()));
}

#[tokio::test]
async fn wrong_settings() {
    let s = server("true").await;
    let make = |url: &str, providers: Vec<Provider>, app: &str| SignInPage::new(s.identity.clone(), Settings { public_url: url.into(), providers, apps: vec![app.into()] });
    let good = || Provider::google("id", "secret");
    assert!(make("https://twodb.example.com", vec![good()], "twodb://signed-in").is_ok());
    for url in ["", "twodb.example.com", "http://twodb.example.com", "https://twodb.example.com/x", "https://10.0.0.1", "ftp://a.b"] {
        assert!(make(url, vec![], "twodb://signed-in").is_err(), "{url}");
    }
    for app in ["https://evil.org", "javascript:alert(1)", "signed-in", "twodb://a?b=c", ""] {
        assert!(make("https://twodb.example.com", vec![], app).is_err(), "{app}");
    }
    let bad: [fn(&mut Provider); 4] = [|p| p.id = "a/b".into(), |p| p.client_secret = String::new(), |p| p.issuer = "http://id.example.com".into(), |p| p.id = "google".into()];
    for (i, change) in bad.into_iter().enumerate() {
        let mut p = good();
        change(&mut p);
        assert!(make("https://twodb.example.com", vec![good(), p], "twodb://signed-in").is_err(), "{i}");
    }
    assert!(!format!("{:?}", good()).contains("secret"));
}
