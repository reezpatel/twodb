//! The whole plugin with the real ones around it, and a provider that is made up.
mod commands;
mod glance;
mod model;
mod niris;
mod nora;
mod own;
mod settings;
mod tools;

use membrain::Membrain;
use membrain_api::*;
use serde_json::{Value, json};
use std::time::Duration;
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_sdk::{Id, Json, Result, StreamMethod};
use twodb_sdk_test::{Caller, TestKernel, user};

fn plugins(k: twodb_kernel::Builder<twodb_sdk::host::Server>) -> twodb_kernel::Builder<twodb_sdk::host::Server> {
    k.private_hosts(vec!["127.0.0.1".into(), "localhost".into()])
        .plugin::<tworouter::TwoRouter>()
        .plugin::<decode::Decode>()
        .plugin::<dispatch::Dispatch>()
        .plugin::<tacktick::Tacktick>()
        .plugin::<Membrain>()
}
pub struct T {
    pub k: TestKernel,
}
impl T {
    pub async fn new() -> T {
        std::sync::LazyLock::force(&model::FAKE);
        let t = T { k: TestKernel::start(plugins).await };
        t.set_up().await;
        t
    }
    async fn set_up(&self) {
        let c = tworouter_api::CreateConnection { name: "fake".into(), provider: "fake".into(), base_url: None, fields: [("api_key".to_string(), "k".to_string())].into(), default_model: Some("big".into()) };
        self.asha().call(c).await.unwrap();
        for name in ["asha", "ben"] {
            self.who(name).call(Start { zone: "Asia/Kolkata".into() }).await.unwrap();
        }
    }
    pub fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name).in_space("Work")
    }
    pub fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    /// All jobs, with their errors as a failure of the test.
    pub async fn jobs(&self) {
        for (name, e) in self.k.run_jobs().await {
            if let Some(e) = e {
                panic!("{name}: {e}");
            }
        }
    }
    pub async fn say_as(&self, who: &str, text: &str) -> Id<Message> {
        let id = Id::new();
        self.who(who).call(Prompt { id, text: text.into(), images: vec![], quote: None }).await.unwrap();
        id
    }
    /// The user says it, and everybody works until nothing is left to do. Gives the messages since then.
    pub async fn say(&self, text: &str) -> Vec<MessageInfo> {
        let before = self.messages().await.last().map_or(0, |m| m.number);
        self.say_as("asha", text).await;
        self.jobs().await;
        self.messages().await.into_iter().filter(|m| m.number > before + 1).collect()
    }
    pub async fn messages(&self) -> Vec<MessageInfo> {
        self.messages_of("asha").await
    }
    pub async fn messages_of(&self, who: &str) -> Vec<MessageInfo> {
        self.who(who).call(OlderMessages { before: i64::MAX, most: 200 }).await.unwrap().messages
    }
    pub async fn niris(&self) -> Vec<NiriInfo> {
        self.asha().call(ListNiris { show: NiriShow::Current, search: String::new(), most: 100 }).await.unwrap().niris
    }
    pub async fn surfaces(&self) -> Vec<SurfaceInfo> {
        self.asha().call(ListSurfaces { owner: SurfaceOwner::All, search: String::new(), archived: false, most: 100 }).await.unwrap().surfaces
    }
    /// All pieces that come until it is silent for a moment.
    pub async fn hear<M: StreamMethod>(&self, who: &str, q: M) -> Result<Vec<M::Item>> {
        let (to, mut from) = tokio::sync::mpsc::channel(100);
        let spaces = vec![self.k.space("Work").await];
        let call = OutsideCall { signed_in: SignedIn::User(user(who)), workspace: self.k.workspace().id(), spaces, method: M::NAME, params: serde_json::to_value(q).unwrap() };
        let work = self.k.kernel().stream_from_outside(call, to);
        tokio::pin!(work);
        let (mut all, mut over) = (vec![], None);
        loop {
            tokio::select! {
                r = &mut work, if over.is_none() => over = Some(r),
                p = tokio::time::timeout(Duration::from_millis(400), from.recv()) => match p {
                    Ok(Some(v)) => all.push(serde_json::from_value(v).unwrap()),
                    _ => return over.unwrap_or(Ok(())).map(|()| all),
                },
            }
        }
    }
    pub async fn preference(&self, f: impl FnOnce(&mut Preference)) -> Preference {
        let mut p = self.asha().call(GetSettings {}).await.unwrap().preference;
        f(&mut p);
        self.asha().call(SavePreference { preference: p }).await.unwrap()
    }
}
/// A line for the made-up model that calls a tool.
pub fn call(tool: &str, input: Value) -> String {
    format!("call {tool} {input}")
}
pub fn use_tool(name: &str, input: Value) -> String {
    call("call_tool", json!({ "name": name, "input": input }))
}
pub fn code<T: std::fmt::Debug>(r: Result<T>) -> String {
    r.unwrap_err().code.to_string()
}
