//! Reaches users whose app is closed.
use crate::{Cx, Error, Has, PluginInfo, Result, UserId, capability, runtime::Notification};
use serde::Serialize;
use std::time::Duration;

/// A notification for [`Cx::push`].
#[derive(Debug, Clone)]
pub struct Push {
    body: std::result::Result<Vec<u8>, String>,
    urgent: bool,
    keep: Duration,
    replaces: Option<String>,
}
impl Push {
    /// `body` is what the service worker of the plugin's website gets, as JSON. It is encrypted for each browser, and may have about
    /// 4,000 bytes.
    ///
    /// **The browser must show something for each one**, otherwise it takes the permission away.
    pub fn new(body: &impl Serialize) -> Self {
        Push { body: serde_json::to_vec(body).map_err(|e| e.to_string()), urgent: false, keep: Duration::from_secs(24 * 3600), replaces: None }
    }
    /// Also wakes a phone that sleeps. For what a person has to see at once.
    pub fn urgent(mut self) -> Self {
        self.urgent = true;
        self
    }
    /// How long the service tries, if the device is off. 24 hours by default.
    pub fn keep(mut self, time: Duration) -> Self {
        self.keep = time;
        self
    }
    /// If the device has not got the last one with the same text yet, it only gets this one.
    pub fn replaces(mut self, what: impl Into<String>) -> Self {
        self.replaces = Some(what.into());
        self
    }
}

impl<P: PluginInfo> Cx<P> {
    /// Sends it to all browsers in which this user allowed notifications of this plugin, and gives back how many there were. None is
    /// not an error, and neither is a service that has a problem. It takes up to half a minute then, so call it from a job.
    ///
    /// The plugin chooses who gets it, so only name users who may know what is in it. Somebody who left the workspace gets nothing.
    pub async fn push(&self, to: UserId, what: Push) -> Result<u32>
    where
        P: Has<capability::Push>,
    {
        let Push { body, urgent, keep, replaces } = what;
        let n = Notification { body: body.map_err(Error::internal)?, urgent, keep, replaces };
        self.context.host.push(self.context.scope.workspace, P::MANIFEST.id, to, n).await
    }
}
