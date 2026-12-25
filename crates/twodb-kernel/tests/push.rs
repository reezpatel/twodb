//! Notifications, sent to a push service made up here.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use twodb_contract::prelude::*;
use twodb_kernel::{Kernel, MasterKey, OutsideCall, PushAddress, SignedIn};
use twodb_push::FakeBrowser;
use twodb_sdk::prelude::*;

mod example_api {
    use twodb_contract::prelude::*;
    contract!("example", methods = [Send]);
    /// Gives back how many browsers there were.
    #[method("example.send", public)]
    pub struct Send { pub to: UserId, pub text: String }
    impl Returns for Send { type Output = u32; type Error = Error; }
}
mod quiet_api {
    use twodb_contract::prelude::*;
    contract!("quiet", methods = [Nothing]);
    #[method("quiet.nothing", public)]
    pub struct Nothing {}
    impl Returns for Nothing { type Output = (); type Error = Error; }
}
use example_api::Send;
twodb_sdk::plugin!(Example, inline = "id = 'example'\nversion = '0.1.0'\ncapabilities = ['push']\nscope.spaces = 'none'");
twodb_sdk::plugin!(Quiet, inline = "id = 'quiet'\nversion = '0.1.0'\nscope.spaces = 'none'");
impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Example>, r: Send| {
            cx.push(r.to, Push::new(&r.text).urgent().keep(Duration::from_secs(60)).replaces("chat 1")).await
        });
    }
}
impl Plugin for Quiet {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |_: Cx<Quiet>, _: quiet_api::Nothing| Ok(()));
    }
}

#[derive(Default)]
struct Seen {
    /// Path, headers and body.
    requests: Vec<(String, HashMap<String, String>, Vec<u8>)>,
    /// The answers to come, by path. Otherwise 201.
    say: HashMap<String, Vec<u16>>,
}
type Service = Arc<Mutex<Seen>>;

async fn service() -> (String, Service) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let seen = Service::default();
    let all = seen.clone();
    tokio::spawn(async move {
        loop {
            let (mut c, _) = listener.accept().await.unwrap();
            let all = all.clone();
            tokio::spawn(async move {
                let mut bytes = vec![];
                loop {
                    let head = loop {
                        if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                            break end;
                        }
                        if c.read_buf(&mut bytes).await.unwrap_or(0) == 0 {
                            return;
                        }
                    };
                    let text = String::from_utf8(bytes[..head].to_vec()).unwrap();
                    let mut lines = text.lines();
                    let path = lines.next().unwrap().split(' ').nth(1).unwrap().to_string();
                    let headers: HashMap<_, _> = lines.filter_map(|l| l.split_once(": ")).map(|(a, b)| (a.to_lowercase(), b.to_string())).collect();
                    let size: usize = headers["content-length"].parse().unwrap();
                    while bytes.len() < head + 4 + size {
                        c.read_buf(&mut bytes).await.unwrap();
                    }
                    let body = bytes[head + 4..head + 4 + size].to_vec();
                    bytes.drain(..head + 4 + size);
                    let status = {
                        let mut all = all.lock().unwrap();
                        let next = all.say.get_mut(&path).filter(|s| !s.is_empty()).map_or(201, |s| s.remove(0));
                        all.requests.push((path, headers, body));
                        next
                    };
                    c.write_all(format!("HTTP/1.1 {status} x\r\nContent-Length: 0\r\n\r\n").as_bytes()).await.unwrap();
                }
            });
        }
    });
    (address, seen)
}

struct T {
    kernel: Kernel,
    home: WorkspaceId,
    asha: UserId,
    ben: UserId,
    url: String,
    seen: Service,
    _folder: tempfile::TempDir,
}
impl T {
    async fn start() -> T {
        let folder = tempfile::tempdir().unwrap();
        let (url, seen) = service().await;
        let kernel = Self::open(folder.path());
        let (asha, ben) = (Id::new(), Id::new());
        let home = kernel.workspaces().create("Home", asha).await.unwrap();
        home.add_member(asha, ben).await.unwrap();
        T { home: home.id(), kernel, asha, ben, url, seen, _folder: folder }
    }
    fn open(folder: &std::path::Path) -> Kernel {
        let k = Kernel::server().plugin::<Example>().plugin::<Quiet>().master_key(MasterKey::new([1; 32]));
        k.private_hosts(vec!["127.0.0.1".into()]).contact("https://chat.example.com").start(folder).unwrap()
    }
    fn address(&self, path: &str, b: &FakeBrowser) -> PushAddress {
        PushAddress { address: format!("{}{path}", self.url), public: b.p256dh(), secret: b.auth() }
    }
    async fn allow(&self, user: UserId, path: &str) -> FakeBrowser {
        let b = FakeBrowser::default();
        self.kernel.add_push(user, self.home, "example", self.address(path, &b)).await.unwrap();
        b
    }
    async fn send(&self, to: UserId, text: &str) -> u32 {
        let params = serde_json::json!({ "to": to, "text": text });
        let call = OutsideCall { signed_in: SignedIn::User(self.asha), workspace: self.home, spaces: vec![], method: "example.send", params };
        self.kernel.call_from_outside(call).await.unwrap().as_u64().unwrap() as u32
    }
    /// The paths since the last time.
    fn paths(&self) -> Vec<String> {
        let mut p: Vec<_> = std::mem::take(&mut self.seen.lock().unwrap().requests).into_iter().map(|r| r.0).collect();
        p.sort();
        p
    }
    fn say(&self, path: &str, answers: &[u16]) {
        self.seen.lock().unwrap().say.insert(path.into(), answers.into());
    }
}

#[tokio::test]
async fn a_browser_gets_it() {
    let t = T::start().await;
    assert_eq!(t.send(t.ben, "hello").await, 0, "nobody has allowed it yet");
    let (phone, laptop) = (t.allow(t.ben, "/phone").await, t.allow(t.ben, "/laptop").await);
    t.allow(t.asha, "/asha").await;
    assert_eq!(t.send(t.ben, "hello").await, 2);
    let requests = t.seen.lock().unwrap().requests.clone();
    assert_eq!(requests.len(), 2);
    for (path, headers, body) in &requests {
        let (right, wrong) = if path == "/phone" { (&phone, &laptop) } else { (&laptop, &phone) };
        assert_eq!(right.decrypt(body).as_deref(), Some(&b"\"hello\""[..]));
        assert_eq!(wrong.decrypt(body), None);
        assert!(!body.windows(5).any(|w| w == b"hello"));
        for (name, value) in [("content-encoding", "aes128gcm"), ("ttl", "60"), ("urgency", "high"), ("topic", &twodb_push::topic("chat 1"))] {
            assert_eq!(headers[name], value, "{name}");
        }
        let signed = &headers["authorization"];
        assert!(signed.ends_with(&format!(", k={}", t.kernel.push_key().await.unwrap())), "{signed}");
        let claims = twodb_push::read(signed.split('.').nth(1).unwrap()).unwrap();
        let claims: serde_json::Value = serde_json::from_slice(&claims).unwrap();
        assert_eq!((&claims["aud"], &claims["sub"]), (&t.url.clone().into(), &"https://chat.example.com".into()));
    }
}

#[tokio::test]
async fn the_key_stays() {
    let t = T::start().await;
    let key = t.kernel.push_key().await.unwrap();
    assert_eq!(t.kernel.push_key().await.unwrap(), key);
    let T { kernel, _folder: folder, .. } = t;
    drop(kernel);
    assert_eq!(T::open(folder.path()).push_key().await.unwrap(), key);
}

#[tokio::test]
async fn problems_of_the_service() {
    let t = T::start().await;
    t.allow(t.ben, "/gone").await;
    t.allow(t.ben, "/busy").await;
    t.allow(t.ben, "/never").await;
    t.allow(t.ben, "/refused").await;
    t.say("/gone", &[410]);
    t.say("/busy", &[503]);
    t.say("/never", &[500, 429, 500, 500]);
    t.say("/refused", &[403]);
    assert_eq!(t.send(t.ben, "x").await, 1);
    assert_eq!(t.paths(), ["/busy", "/busy", "/gone", "/never", "/never", "/never", "/refused"]);
    t.say("/never", &[]);
    assert_eq!(t.send(t.ben, "x").await, 3, "only what is gone is forgotten");
    assert_eq!(t.paths(), ["/busy", "/never", "/refused"]);
}

#[tokio::test]
async fn whose_browser() {
    let t = T::start().await;
    let b = t.allow(t.ben, "/shared").await;
    // Now Asha signs in there.
    t.kernel.add_push(t.asha, t.home, "example", t.address("/shared", &b)).await.unwrap();
    assert_eq!((t.send(t.ben, "for Ben").await, t.send(t.asha, "for Asha").await), (0, 1));
    // Ben cannot take away hers.
    t.kernel.remove_push(t.ben, t.home, "example", t.address("/shared", &b).address).await.unwrap();
    assert_eq!(t.send(t.asha, "x").await, 1);
    t.kernel.remove_push(t.asha, t.home, "example", t.address("/shared", &b).address).await.unwrap();
    assert_eq!(t.send(t.asha, "x").await, 0);
}

#[tokio::test]
async fn who_left_gets_nothing() {
    let t = T::start().await;
    t.allow(t.ben, "/ben").await;
    let home = t.kernel.workspaces().get(t.home).unwrap();
    t.kernel.workspaces().set_disabled_users([t.ben].into());
    assert_eq!(t.send(t.ben, "x").await, 0, "disabled");
    t.kernel.workspaces().set_disabled_users([].into());
    assert_eq!(t.send(t.ben, "x").await, 1);
    home.remove_member(t.asha, t.ben).await.unwrap();
    assert_eq!(t.send(t.ben, "x").await, 0);
    let e = t.kernel.add_push(t.ben, t.home, "example", t.address("/ben", &FakeBrowser::default())).await.unwrap_err();
    assert_eq!(e.code, "member.not_found");
    home.add_member(t.asha, t.ben).await.unwrap();
    assert_eq!(t.send(t.ben, "x").await, 0, "they have to allow it again");
    assert_eq!(t.send(Id::new(), "x").await, 0, "a stranger");
}

#[tokio::test]
async fn wrong_addresses() {
    let t = T::start().await;
    let b = FakeBrowser::default();
    let good = t.address("/x", &b);
    let with = |address: &str| PushAddress { address: address.into(), ..good.clone() };
    for (plugin, a, code) in [
        ("quiet", good.clone(), "push.not_possible"),
        ("other", good.clone(), "push.not_possible"),
        ("example", with("ftp://push.example.com"), "address.invalid"),
        ("example", with("http://push.example.com"), "push.address"),
        ("example", with("https://192.168.0.1/x"), "address.private"),
        ("example", with(&format!("https://push.example.com/{}", "x".repeat(2000))), "push.address"),
        ("example", PushAddress { public: b.auth(), ..good.clone() }, "push.address"),
        ("example", PushAddress { secret: "".into(), ..good.clone() }, "push.address"),
    ] {
        let e = t.kernel.add_push(t.ben, t.home, plugin, a.clone()).await.expect_err(&a.address);
        assert_eq!(e.code, code, "{}", a.address);
    }
    t.kernel.add_push(t.ben, t.home, "example", with("https://push.example.com/x")).await.unwrap();
}

#[tokio::test]
async fn only_the_latest_browsers() {
    let t = T::start().await;
    for n in 0..22 {
        t.allow(t.ben, &format!("/{n:02}")).await;
        t.kernel.move_time(Duration::from_secs(1));
    }
    t.allow(t.ben, "/00").await;
    t.allow(t.asha, "/asha").await;
    t.send(t.ben, "x").await;
    let left: Vec<_> = [0].into_iter().chain(3..22).map(|n| format!("/{n:02}")).collect();
    assert_eq!(t.paths(), left);
}

#[tokio::test]
async fn too_large() {
    let t = T::start().await;
    t.allow(t.ben, "/ben").await;
    let send = |n: usize| {
        let params = serde_json::json!({ "to": t.ben, "text": "x".repeat(n) });
        t.kernel.call_from_outside(OutsideCall { signed_in: SignedIn::User(t.asha), workspace: t.home, spaces: vec![], method: "example.send", params })
    };
    assert_eq!(send(twodb_push::LARGEST - 2).await.unwrap(), 1);
    assert_eq!(send(twodb_push::LARGEST - 1).await.unwrap_err().code, "internal");
}

#[tokio::test]
async fn it_needs_a_master_key() {
    let folder = tempfile::tempdir().unwrap();
    let Err(e) = Kernel::server().plugin::<Example>().start(folder.path()) else { panic!("it started") };
    assert_eq!(e.0, ["example uses push, which needs a master key"]);
}
