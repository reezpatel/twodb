//! Jobs and events.
use crate::ContractInfo;
use serde::{Serialize, de::DeserializeOwned};
use std::time::Duration;

/// Implemented by `#[job]`. Work that runs later, and again if it fails.
pub trait Job: Serialize + DeserializeOwned + Send + 'static {
    type Contract: ContractInfo;
    const NAME: &'static str;
    /// How often it is tried again after it failed.
    const RETRY: u32;
    /// How long one try may take.
    const MINUTES: u32;
    /// It takes no place from other jobs.
    const AGENT: bool = false;

    /// Not before this time has passed.
    fn after(self, time: Duration) -> Planned<Self>
    where
        Self: Sized,
    {
        Planned::from(self).after(time)
    }
    /// Jobs of a plugin with the same key never run at the same time. If one fails, the later ones
    /// wait until it worked or was given up.
    fn key(self, key: impl Into<String>) -> Planned<Self>
    where
        Self: Sized,
    {
        Planned::from(self).key(key)
    }
    /// Like `key`, and does nothing if the same kind of job is already waiting with this key.
    fn once(self, key: impl Into<String>) -> Planned<Self>
    where
        Self: Sized,
    {
        Planned::from(self).once(key)
    }
    /// Runs when nothing else is waiting in this workspace.
    fn low_priority(self) -> Planned<Self>
    where
        Self: Sized,
    {
        Planned::from(self).low_priority()
    }
}

/// A job, and when it should run.
#[derive(Debug, Clone)]
pub struct Planned<J> {
    #[doc(hidden)]
    pub job: J,
    #[doc(hidden)]
    pub after: Duration,
    #[doc(hidden)]
    pub key: Option<String>,
    #[doc(hidden)]
    pub once: bool,
    #[doc(hidden)]
    pub low: bool,
}

impl<J: Job> From<J> for Planned<J> {
    fn from(job: J) -> Self {
        Planned { job, after: Duration::ZERO, key: None, once: false, low: false }
    }
}
impl<J> Planned<J> {
    /// See [`Job::after`].
    pub fn after(self, after: Duration) -> Self {
        Planned { after, ..self }
    }
    /// See [`Job::key`].
    pub fn key(self, key: impl Into<String>) -> Self {
        Planned { key: Some(key.into()), once: false, ..self }
    }
    /// See [`Job::once`].
    pub fn once(self, key: impl Into<String>) -> Self {
        Planned { key: Some(key.into()), once: true, ..self }
    }
    /// See [`Job::low_priority`].
    pub fn low_priority(self) -> Self {
        Planned { low: true, ..self }
    }
}

/// Implemented by `#[event]`. Something that happened, for whoever wants to know.
pub trait Event: Serialize + DeserializeOwned + Send + 'static {
    type Contract: ContractInfo;
    const NAME: &'static str;
}

#[diagnostic::on_unimplemented(message = "`{Self}` is not listed in `contract!`", note = "add it: contract!(\"..\", jobs = [{Self}, ..])")]
pub trait ListedJob {}
#[diagnostic::on_unimplemented(message = "`{Self}` is not listed in `contract!`", note = "add it: contract!(\"..\", events = [{Self}, ..])")]
pub trait ListedEvent {}
#[doc(hidden)]
pub const fn listed_job<T: ListedJob>() {}
#[doc(hidden)]
pub const fn listed_event<T: ListedEvent>() {}
