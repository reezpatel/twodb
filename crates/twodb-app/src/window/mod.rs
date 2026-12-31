//! The Tauri part: one window with the page of the app, its commands, menu and menu bar.
mod commands;
mod desktop;

pub use desktop::Entry;

use crate::{App, Device, Event, Kind, System, app::lock, client::HomeId, is_web_or_mail, secrets};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Context, Emitter, Manager, RunEvent, Url, WindowEvent, Wry, async_runtime::spawn};
#[cfg(not(target_os = "android"))]
use tauri::{WebviewWindowBuilder, webview::NewWindowResponse};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex as AsyncMutex;
use twodb_contract::{Error, Result};

#[cfg(target_os = "android")]
#[path = "phone.rs"]
pub(crate) mod phone;

#[cfg(target_os = "android")]
static APP_IDENTIFIER: OnceLock<String> = OnceLock::new();

/// Every event has this name.
const EVENT: &str = "app";
const MAIN: &str = "main";

/// An app with its own entries in the menu, by the title of the menu. Titles `File`, `Edit` and `Window` add to those that are
/// there anyway. The page gets [`Event::Menu`] with the id.
pub struct Window {
    pub kind: Kind,
    pub menu: &'static [(&'static str, &'static [Entry])],
    /// Additional app-scoped IPC commands. Existing apps need no custom handler.
    pub commands: Option<fn() -> Box<dyn Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync>>,
    #[cfg(target_os = "android")]
    pub android: Option<fn() -> tauri::plugin::TauriPlugin<Wry>>,
}

impl Window {
    pub fn new(kind: Kind, menu: &'static [(&'static str, &'static [Entry])]) -> Self {
        Self { kind, menu, commands: None, #[cfg(target_os = "android")] android: None }
    }
}

struct Tauri(AppHandle);
impl System for Tauri {
    fn tell(&self, e: Event) {
        let _ = self.0.emit_to(MAIN, EVENT, e);
    }
    fn notify(&self, title: &str, text: &str) {
        if let Err(e) = self.0.notification().builder().title(title).body(text).show() {
            tracing::warn!("a notification was not shown: {e}");
        }
    }
    fn badge(&self, count: u32) {
        desktop::badge(&self.0, count);
    }
}
/// Ends the app if the page does not answer.
#[cfg(not(target_os = "android"))]
#[derive(Default)]
struct Quitting(Mutex<Option<JoinHandle<()>>>);

/// The app once it is open. If that does not work, e.g. because the disk is full, the window is there anyway: the page shows why,
/// and each try opens it again.
pub struct Running {
    pub kind: Kind,
    handle: AppHandle,
    pub(crate) app: OnceLock<App>,
    opening: AsyncMutex<()>,
    /// Links that came before.
    early: Mutex<Vec<String>>,
}
impl Running {
    /// For an app-scoped command: the same authenticated workspace used by the standard commands.
    pub async fn workspace(&self, home: twodb_client::HomeId) -> Result<twodb_client::Workspace> {
        self.app().await?.workspace(home).await
    }

    pub async fn app_handle(&self) -> Result<App> {
        self.app().await
    }

    fn now(&self) -> Option<&App> {
        self.app.get()
    }
    async fn app(&self) -> Result<App> {
        if let Some(a) = self.now() {
            return Ok(a.clone());
        }
        let _one = self.opening.lock().await;
        if let Some(a) = self.now() {
            return Ok(a.clone());
        }
        let device = device(&self.handle).map_err(Error::internal)?;
        let a = App::open(self.kind, device, Arc::new(Tauri(self.handle.clone())))
            .await
            .inspect_err(|e| tracing::error!(detail = e.detail, "the app does not open: {e}"))?;
        a.set_in_front(self.handle.get_webview_window(MAIN).is_none_or(|w| w.is_focused().unwrap_or(true)));
        // With the lock, so that no link can come in between.
        let mut early = lock(&self.early);
        let _ = self.app.set(a.clone());
        early.drain(..).for_each(|l| a.link(&l));
        Ok(a)
    }
    fn link(&self, link: &str) {
        let mut early = lock(&self.early);
        match self.now() {
            Some(a) => a.link(link),
            None => early.push(link.into()),
        }
    }
}

fn device(app: &AppHandle) -> std::result::Result<Device, Box<dyn std::error::Error>> {
    let folder = app.path().app_local_data_dir()?;
    let secrets = secrets::of_this_system(app, &app.config().identifier, &folder)?;
    let downloads = if cfg!(target_os = "android") {
        folder.join("exports")
    } else {
        app.path().download_dir().or_else(|_| app.path().home_dir().map(|h| h.join("Downloads")))?
    };
    Ok(Device { name: name(), folder, downloads, secrets })
}
#[cfg(target_os = "android")]
fn name() -> String {
    APP_IDENTIFIER.get().cloned().unwrap_or_else(|| "Android".into())
}
#[cfg(not(target_os = "android"))]
fn name() -> String {
    // `hostname` gives a name of the network, which changes with it.
    let program = |p: &str, a: &[&str]| {
        std::process::Command::new(p).args(a).output().ok().filter(|o| o.status.success()).and_then(|o| String::from_utf8(o.stdout).ok())
    };
    let found = if cfg!(target_os = "macos") { program("/usr/sbin/scutil", &["--get", "ComputerName"]) } else { program("hostname", &[]) };
    let found: String = found.unwrap_or_default().trim().chars().take(60).collect();
    if found.is_empty() { "this computer".into() } else { found }
}

/// The page itself, and the frames it fills in. A link of a stranger must never replace the page, as its commands would work there.
fn may_show(url: &Url, dev: Option<&Url>) -> bool {
    let own = url.scheme() == "tauri" && url.host_str() == Some("localhost");
    let android = cfg!(target_os = "android") && url.scheme() == "http" && url.host_str() == Some("tauri.localhost");
    own || android || matches!(url.as_str(), "about:blank" | "about:srcdoc") || dev.is_some_and(|d| d.origin() == url.origin())
}

impl Window {
    /// Private Android host entry point. It uses the same App and encrypted workspace
    /// lifecycle as the React screen; no second native repository is created.
    #[cfg(target_os = "android")]
    pub async fn native(handle: &AppHandle<Wry>) -> Result<App> {
        handle.state::<Running>().app().await
    }
    #[cfg(target_os = "android")]
    pub fn is_ready(handle: &AppHandle<Wry>) -> bool {
        handle.try_state::<Running>().is_some()
    }
    #[cfg(target_os = "android")]
    pub async fn remember_workspace(handle: &AppHandle<Wry>, home: &str) -> Result<()> {
        if handle.state::<Running>().kind.plugin != "keeper" {
            return Ok(());
        }
        let id: HomeId = home.parse().map_err(|_| Error::new("keeper.invalid", "The selected workspace id is invalid."))?;
        if !handle.state::<Running>().app().await?.client().homes().iter().any(|h| h.id == id) {
            return Err(Error::new("keeper.workspace_changed", "The selected workspace is not on this phone."));
        }
        handle.state::<Arc<phone::Phone<Wry>>>().active_workspace(home)
    }
    #[cfg(target_os = "android")]
    pub fn forget_workspace(handle: &AppHandle<Wry>, home: &str) -> Result<()> {
        if handle.state::<Running>().kind.plugin != "keeper" {
            return Ok(());
        }
        handle.state::<Arc<phone::Phone<Wry>>>().forget_workspace(home)
    }
    /// Runs the app until it is quit. `context` is `tauri::generate_context!()`; the window in its settings needs `"create": false`
    /// and the label `main`.
    pub fn run(self, context: Context<Wry>) {
        let Window { kind, menu, commands, .. } = self;
        #[cfg(target_os = "android")]
        let android = self.android;
        let mut builder = tauri::Builder::default();
        let common = commands::all();
        if let Some(commands) = commands {
            let own = commands();
            builder = builder.invoke_handler(move |invoke| {
                let custom = matches!(
                    invoke.message.command(),
                    "twodrive_read"
                        | "twodrive_save"
                        | "twodrive_upload_start"
                        | "twodrive_upload_chunk"
                        | "twodrive_upload_finish"
                        | "twodrive_upload_cancel"
                );
                if custom { own(invoke) } else { common(invoke) }
            });
        } else {
            builder = builder.invoke_handler(common);
        }
        // Phones have no application menu, tray or single-instance plugin. Android delivers the deep link to this activity.
        #[cfg(not(target_os = "android"))]
        {
            builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| desktop::show(app)));
        }
        #[cfg(target_os = "android")]
        {
            if let Some(plugin) = android {
                builder = builder.plugin(plugin());
            }
            builder = builder.plugin(phone::init());
        }
        #[cfg(not(target_os = "android"))]
        let builder = builder.manage(Quitting::default());
        let app = builder
            .plugin(tauri_plugin_deep_link::init())
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_opener::init())
            .setup(move |app| {
                let handle = app.handle().clone();
                app.manage(Running {
                    kind,
                    handle: handle.clone(),
                    app: OnceLock::new(),
                    opening: AsyncMutex::default(),
                    early: Mutex::default(),
                });
                #[cfg(target_os = "android")]
                {
                    let _ = APP_IDENTIFIER.set(handle.state::<Arc<phone::Phone<Wry>>>().name());
                }
                app.deep_link().on_open_url({
                    let handle = handle.clone();
                    move |e| {
                        e.urls().iter().for_each(|u| {
                            if cfg!(target_os = "android")
                                && u.scheme() == kind.link.split("://").next().unwrap_or_default()
                                && u.host_str() == Some("capture")
                            {
                                return;
                            }
                            handle.state::<Running>().link(u.as_str());
                        });
                        #[cfg(not(target_os = "android"))]
                        desktop::show(&handle);
                    }
                });
                // It was started by the link.
                for u in app.deep_link().get_current().ok().flatten().into_iter().flatten() {
                    handle.state::<Running>().link(u.as_str());
                }
                // Only our own: which program opens the others is up to the user.
                #[cfg(target_os = "linux")]
                app.deep_link().register(kind.link.split("://").next().unwrap_or_default())?;
                #[cfg(not(target_os = "android"))]
                {
                    desktop::menu(&handle, kind.name, menu)?;
                    desktop::tray(&handle, kind.name)?;
                }
                #[cfg(target_os = "android")]
                let _ = menu;
                // Android creates the main WebView automatically from the window configuration.
                #[cfg(not(target_os = "android"))]
                make_window(&handle, kind)?;
                // Not waited for: the page asks as well. Only now, as the number at the icon needs the window.
                spawn(async move { handle.state::<Running>().app().await.map(drop) });
                Ok(())
            })
            .build(context)
            .unwrap_or_else(|e| {
                eprintln!("{} could not be started: {e}", kind.name);
                std::process::exit(1)
            });
        app.run(|app, e| match e {
            RunEvent::WindowEvent { event: WindowEvent::Focused(yes), .. } => {
                if let Some(a) = app.try_state::<Running>().as_ref().and_then(|r| r.now()) {
                    a.set_in_front(yes);
                }
            }
            // A phone closes the activity; there is no hidden desktop window to keep alive.
            #[cfg(not(target_os = "android"))]
            RunEvent::WindowEvent { event: WindowEvent::CloseRequested { api, .. }, .. } => {
                api.prevent_close();
                desktop::hide(app);
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => desktop::show(app),
            RunEvent::Exit => {
                if let Some(a) = app.try_state::<Running>().as_ref().and_then(|r| r.now()) {
                    a.close();
                }
            }
            _ => {}
        });
    }
}

#[cfg(not(target_os = "android"))]
fn make_window(handle: &AppHandle, kind: Kind) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let config = handle.config();
    let window = config.app.windows.iter().find(|w| w.label == MAIN).ok_or("the settings have no window `main`")?;
    let dev = if tauri::is_dev() { config.build.dev_url.clone() } else { None };
    let opener = handle.clone();
    WebviewWindowBuilder::from_config(handle, window)?
        .on_navigation(move |url| may_show(url, dev.as_ref()))
        // Links in mails open a new window. That is the browser of the system.
        .on_new_window(move |url, _| {
            open(&opener, &kind, url.as_str());
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}
/// A link that this app opens itself goes to the page.
fn open(handle: &AppHandle, kind: &Kind, address: &str) -> bool {
    let own = kind.links.iter().any(|l| address.to_ascii_lowercase().starts_with(l));
    if own {
        handle.state::<Running>().link(address);
        return true;
    }
    is_web_or_mail(address) && handle.opener().open_url(address, None::<&str>).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_replaces_the_page() {
        let may = |u: &str, dev: Option<&str>| may_show(&u.parse().unwrap(), dev.map(|d| d.parse().unwrap()).as_ref());
        for yes in ["tauri://localhost/", "tauri://localhost/mail/inbox", "about:srcdoc", "about:blank"] {
            assert!(may(yes, None), "{yes}");
        }
        for no in [
            "https://example.com",
            "http://localhost:5179/",
            "file:///etc/passwd",
            "tauri://other/",
            "data:text/html,x",
            "javascript:alert(1)",
            "about:config",
        ] {
            assert!(!may(no, None), "{no}");
        }
        assert!(
            may("http://localhost:5179/mail", Some("http://localhost:5179")) && !may("http://localhost:1/", Some("http://localhost:5179"))
        );
    }
}
