#![doc = include_str!("../README.md")]
mod app;
pub mod files;
mod network;
pub mod secrets;
#[cfg(feature = "window")]
pub mod window;

pub use app::{App, Device, Event, HomeInfo, News, Outside, Sync, System, is_web_or_mail};
pub use twodb_client as client;

use serde_json::Value;
use std::{future::Future, pin::Pin, sync::Arc};
use twodb_client::{Settings, Workspace};
use twodb_contract::{Result, SpaceId};

pub type Pending<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// What an app is: one plugin with its screens.
#[derive(Clone, Copy)]
pub struct Kind {
    /// Of the plugin, e.g. `engage`. The screens can only call its methods, and only open files of its tables.
    pub plugin: &'static str,
    /// For people.
    pub name: &'static str,
    /// Where the browser goes after signing in, e.g. `twodb-engage://signed-in`. The server must know it (`TWODB_APPS`).
    pub link: &'static str,
    /// Other links the app opens, with the colon, e.g. `mailto:`. The screens get them.
    pub links: &'static [&'static str],
    /// Which tables belong to which part of the screens. A change of one is told as that part.
    pub areas: &'static [(&'static str, &'static [&'static str])],
    /// Adds the tables of the plugin and their search.
    pub settings: fn(Settings) -> Settings,
    pub open: fn(Workspace) -> Arc<dyn Plugin>,
}

/// The plugin in one workspace on this device, such as `Engage` of `engage-client`.
pub trait Plugin: Send + std::marker::Sync + 'static {
    fn workspace(&self) -> &Workspace;
    /// A method of the plugin, answered on the device or by the server. Links to files that it gives back are made with
    /// [`files::Here`]: the screens can open no others.
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>>;
    /// Runs as long as the workspace is open, for notifications and the number at the icon.
    fn run(self: Arc<Self>, _out: Outside) -> Pending<'static, ()> {
        Box::pin(async {})
    }
}
