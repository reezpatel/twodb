//! Notifications for closed websites.
use crate::Kernel;
use futures_util::{FutureExt, future::{BoxFuture, join_all}};
use std::time::Duration;
use twodb_contract::kernel::server_place;
use twodb_push::{Receiver, ServerKey, encrypt};
use twodb_sdk::{Error, Result, UserId, WorkspaceId, runtime::Notification};
use twodb_workspace::PushAddress;

const KEY: &str = "push_key";
/// Of a request to the service of a browser.
const TIMEOUT: Duration = Duration::from_secs(10);
/// How long to wait before the next try, if the service has a problem.
const AGAIN: [Duration; 2] = [Duration::from_secs(1), Duration::from_secs(4)];

/// What a plugin wanted to send, for tests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pushed {
    pub user: UserId,
    pub plugin: &'static str,
    pub body: serde_json::Value,
    pub urgent: bool,
    pub replaces: Option<String>,
}

enum Answer {
    Arrived,
    Gone,
    Failed(String),
}

fn shown(e: twodb_push::Error) -> Error {
    match e {
        twodb_push::Error::Address => Error::new("push.address", "The keys of the browser cannot be used."),
        twodb_push::Error::TooLarge => Error::internal(format!("a notification may have {} bytes at most", twodb_push::LARGEST)),
        twodb_push::Error::Internal => Error::internal(e),
    }
}

impl Kernel {
    /// Browsers need it to make an address. Always the same: with another one, all addresses stop working.
    pub async fn push_key(&self) -> Result<String> {
        Ok(self.server_key().await?.public())
    }
    async fn server_key(&self) -> Result<ServerKey> {
        let keys = self.workspaces.keys().clone();
        let bytes = self
            .workspaces
            .shared(move |c| {
                let found = c.prepare_cached("SELECT value FROM _kernel_kv WHERE plugin = 'kernel' AND secret = 1 AND key = ?1").and_then(|mut q| {
                    let mut rows = q.query([KEY])?;
                    rows.next()?.map(|r| r.get::<_, Vec<u8>>(0)).transpose()
                });
                if let Some(sealed) = found.map_err(Error::internal)? {
                    return keys.unseal(server_place(), "kernel", KEY, &sealed);
                }
                let new = ServerKey::generate().map_err(shown)?;
                let sealed = keys.seal(server_place(), "kernel", KEY, &new)?;
                c.execute("INSERT INTO _kernel_kv(plugin, secret, key, value) VALUES('kernel', 1, ?1, ?2)", (KEY, sealed)).map_err(Error::internal)?;
                Ok(new)
            })
            .await?;
        ServerKey::open(&bytes).map_err(shown)
    }

    /// Notifications of `plugin` for this user go to this browser too. Apps call it each time they are opened: addresses change, and
    /// another user may have used the browser.
    pub async fn add_push(&self, user: UserId, workspace: WorkspaceId, plugin: &str, a: PushAddress) -> Result<()> {
        if !self.manifests.iter().any(|m| m.id == plugin && m.capabilities.contains(&"push")) {
            return Err(Error::new("push.not_possible", "This plugin sends no notifications."));
        }
        Receiver::new(&a.public, &a.secret).map_err(shown)?;
        let url = self.client.check(&a.address)?;
        // An address of the own network got through `check` only if the admin allows it.
        let own = url.host_str().is_some_and(|h| h == "localhost" || h.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback()));
        if a.address.len() > 2000 || (url.scheme() != "https" && !own) {
            return Err(Error::new("push.address", "This is not the address of a push service."));
        }
        self.workspaces.get(workspace)?.add_push(user, plugin, a, self.now()).await
    }
    pub async fn remove_push(&self, user: UserId, workspace: WorkspaceId, plugin: &str, address: String) -> Result<()> {
        self.workspaces.get(workspace)?.remove_push(user, Some((plugin, address))).await
    }

    /// What plugins sent so far, with [`record_pushes`](crate::Builder::record_pushes).
    pub fn pushed(&self) -> Vec<Pushed> {
        self.pushed.as_ref().map(|p| p.lock().unwrap_or_else(|e| e.into_inner()).clone()).unwrap_or_default()
    }

    pub(crate) fn push(&self, workspace: WorkspaceId, plugin: &'static str, user: UserId, n: Notification) -> BoxFuture<'static, Result<u32>> {
        let k = self.clone();
        async move {
            let w = k.workspaces.get(workspace)?;
            // Not an error for the plugin: somebody can leave at any time.
            if w.check(Some(user), &[], true).await.is_err() {
                return Ok(0);
            }
            if n.body.len() > twodb_push::LARGEST {
                return Err(shown(twodb_push::Error::TooLarge));
            }
            if let Some(all) = &k.pushed {
                let body = serde_json::from_slice(&n.body).map_err(Error::internal)?;
                all.lock().unwrap_or_else(|e| e.into_inner()).push(Pushed { user, plugin, body, urgent: n.urgent, replaces: n.replaces });
                return Ok(1);
            }
            let to = w.push_addresses(user, plugin).await?;
            if to.is_empty() {
                return Ok(0);
            }
            let key = k.server_key().await?;
            let all = join_all(to.into_iter().map(|a| k.send(&key, a, &n))).await;
            let mut arrived = 0;
            for (address, answer) in all {
                match answer {
                    Answer::Arrived => arrived += 1,
                    Answer::Gone => w.remove_push(user, Some((plugin, address))).await?,
                    // Without the address: whoever has it knows the browser of the user.
                    Answer::Failed(why) => tracing::warn!(plugin, %user, "a notification was not sent: {why}"),
                }
            }
            Ok(arrived)
        }
        .boxed()
    }

    async fn send(&self, key: &ServerKey, a: PushAddress, n: &Notification) -> (String, Answer) {
        let mut waits = AGAIN.into_iter();
        loop {
            let (answer, again) = match self.send_once(key, &a, n).await {
                Ok(200..=299) => (Answer::Arrived, false),
                Ok(404 | 410) => (Answer::Gone, false),
                Ok(status) => (Answer::Failed(format!("the service answered {status}")), status == 429 || status >= 500),
                Err(why) => (Answer::Failed(why), true),
            };
            match waits.next() {
                Some(wait) if again => tokio::time::sleep(wait).await,
                _ => return (a.address, answer),
            }
        }
    }
    async fn send_once(&self, key: &ServerKey, a: &PushAddress, n: &Notification) -> Result<u16, String> {
        let url = self.client.check(&a.address).map_err(|e| e.to_string())?;
        let body = Receiver::new(&a.public, &a.secret).and_then(|to| encrypt(&to, &n.body)).map_err(|e| e.to_string())?;
        let signed = key.authorization(&url.origin().ascii_serialization(), &self.contact, self.now() / 1000).map_err(|e| e.to_string())?;
        let mut request = self.client.post(&a.address).map_err(|e| e.to_string())?;
        request = request.header("Authorization", signed).header("Content-Encoding", "aes128gcm").header("Content-Type", "application/octet-stream");
        request = request.header("TTL", n.keep.as_secs().to_string()).header("Urgency", if n.urgent { "high" } else { "normal" });
        if let Some(replaces) = &n.replaces {
            // Only a few letters are allowed, and the service need not know what it means.
            request = request.header("Topic", twodb_push::topic(replaces));
        }
        // The text of the error can have the address.
        let reply = request.body(body).timeout(TIMEOUT).send().await.map_err(|e| e.without_url().to_string())?;
        Ok(reply.status().as_u16())
    }
}
