//! The window, the menu and the menu bar.
#[cfg(target_os = "android")]
use super::phone;
#[cfg(not(target_os = "android"))]
use super::{EVENT, Quitting};
#[cfg(not(target_os = "android"))]
use super::{MAIN, Running};
#[cfg(not(target_os = "android"))]
use crate::{Event, app::lock};
#[cfg(target_os = "android")]
use std::sync::Arc;
#[cfg(not(target_os = "android"))]
use std::time::Duration;
#[cfg(not(target_os = "android"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager};
#[cfg(not(target_os = "android"))]
use tauri::{
    async_runtime::spawn,
    image::Image,
    menu::{AboutMetadataBuilder, Menu, MenuEvent, MenuItem, MenuItemBuilder, SubmenuBuilder},
    tray::TrayIconBuilder,
};
#[cfg(not(target_os = "android"))]
use twodb_contract::{Error, Result};

#[cfg(not(target_os = "android"))]
const TRAY: &str = "main";
/// So long the page may take to save what is only there.
#[cfg(not(target_os = "android"))]
const LAST_SAVE: Duration = Duration::from_secs(4);
#[cfg(not(target_os = "android"))]
const OWN: [&str; 4] = ["app.quit", "app.show", "app.close", "tray.quit"];

/// An entry of the menu.
pub struct Entry {
    /// The page gets it with [`Event::Menu`].
    pub id: &'static str,
    pub text: &'static str,
    /// E.g. `CmdOrCtrl+N`.
    pub keys: Option<&'static str>,
}

pub fn show(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    #[cfg(not(target_os = "android"))]
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.show().and_then(|_| w.unminimize()).and_then(|_| w.set_focus());
    }
}
#[cfg(not(target_os = "android"))]
pub fn hide(app: &AppHandle) {
    if let Some(a) = app.state::<Running>().now() {
        a.set_in_front(false);
    }
    // The whole app, so that a click on a notification brings the window back.
    #[cfg(target_os = "macos")]
    let _ = app.hide();
    #[cfg(not(target_os = "macos"))]
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.hide();
    }
}
/// What is only on the page is saved first. If the page does not answer at all, the app ends anyway.
#[cfg(not(target_os = "android"))]
fn quit(app: &AppHandle) {
    {
        let _ = app.emit_to(MAIN, EVENT, Event::Quit);
        let handle = app.clone();
        let end = spawn(async move {
            tokio::time::sleep(LAST_SAVE).await;
            handle.exit(0);
        });
        if let Some(before) = lock(&app.state::<Quitting>().0).replace(end) {
            before.abort();
        }
    }
}
/// The page has something to ask.
#[cfg(not(target_os = "android"))]
pub fn stay(app: &AppHandle) {
    if let Some(end) = lock(&app.state::<Quitting>().0).take() {
        end.abort();
    }
    show(app);
}
#[cfg(not(target_os = "android"))]
fn chosen(app: &AppHandle, e: MenuEvent) {
    match e.id().as_ref() {
        "app.quit" | "tray.quit" => quit(app),
        "app.show" => show(app),
        "app.close" => hide(app),
        id => {
            show(app);
            let _ = app.emit_to(MAIN, EVENT, Event::Menu { id: id.into() });
        }
    }
}

#[cfg(not(target_os = "android"))]
pub fn menu(app: &AppHandle, name: &str, own: &[(&str, &[Entry])]) -> tauri::Result<()> {
    let item = |id: &str, text: &str, keys: Option<&str>| {
        let i = MenuItemBuilder::with_id(id, text);
        if let Some(k) = keys { i.accelerator(k).build(app) } else { i.build(app) }
    };
    let entries = |title: &str| {
        own.iter()
            .filter(|m| m.0 == title)
            .flat_map(|m| m.1)
            .map(|e| {
                debug_assert!(!OWN.contains(&e.id));
                item(e.id, e.text, e.keys)
            })
            .collect::<tauri::Result<Vec<_>>>()
    };
    let about = AboutMetadataBuilder::new().version(Some(app.package_info().version.to_string())).build();
    // Not the entry of the system for quitting, which would not wait for the page.
    let first = SubmenuBuilder::new(app, name)
        .about(Some(about))
        .separator()
        .item(&item("settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .item(&item("account", "Account…", None)?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&item("app.quit", &format!("Quit {name}"), Some("CmdOrCtrl+Q"))?)
        .build()?;
    let mut file = SubmenuBuilder::new(app, "File");
    for i in &entries("File")? {
        file = file.item(i);
    }
    let file = file.separator().item(&item("app.close", "Close Window", Some("CmdOrCtrl+W"))?).build()?;
    let mut edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all();
    for i in &entries("Edit")? {
        edit = edit.item(i);
    }
    let menu = Menu::with_items(app, &[&first, &file, &edit.build()?])?;
    for (title, _) in own.iter().filter(|m| !["File", "Edit", "Window"].contains(&m.0)) {
        let mut m = SubmenuBuilder::new(app, *title);
        for i in &entries(title)? {
            m = m.item(i);
        }
        menu.append(&m.build()?)?;
    }
    let mut window = SubmenuBuilder::new(app, "Window").minimize().maximize().fullscreen();
    for i in &entries("Window")? {
        window = window.item(i);
    }
    menu.append(&window.build()?)?;
    app.set_menu(menu)?;
    app.on_menu_event(chosen);
    Ok(())
}
/// Beside the clock.
#[cfg(not(target_os = "android"))]
pub fn tray(app: &AppHandle, name: &str) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "app.show", format!("Open {name}"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray.quit", "Quit", true, None::<&str>)?;
    let mut t = TrayIconBuilder::with_id(TRAY).menu(&Menu::with_items(app, &[&open, &quit])?).tooltip(name);
    if let Some(i) = app.default_window_icon() {
        t = t.icon(Image::new_owned(i.rgba().to_vec(), i.width(), i.height()));
    }
    t.build(app).map(drop)
}
/// At the icon in the Dock, and in the menu bar.
pub fn badge(app: &AppHandle, count: u32) {
    #[cfg(not(target_os = "android"))]
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.set_badge_count((count > 0).then_some(count.into()));
    }
    #[cfg(not(target_os = "android"))]
    if let Some(t) = app.tray_by_id(TRAY) {
        let _ = t.set_title((count > 0).then(|| count.to_string()));
    }
    #[cfg(target_os = "android")]
    if let Some(phone) = app.try_state::<Arc<phone::Phone<tauri::Wry>>>() {
        let _ = phone.badge(count);
    }
}

#[cfg(target_os = "macos")]
pub fn open_links_here(id: &str, links: &[&str]) -> Result<()> {
    use core_foundation::{
        base::TCFType,
        string::{CFString, CFStringRef},
    };
    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn LSSetDefaultHandlerForURLScheme(scheme: CFStringRef, id: CFStringRef) -> i32;
    }
    let id = CFString::new(id);
    for l in links {
        let scheme = CFString::new(l.trim_end_matches(':'));
        // SAFETY: both texts live until it returns, and it keeps neither. macOS asks the user itself.
        let status = unsafe { LSSetDefaultHandlerForURLScheme(scheme.as_concrete_TypeRef(), id.as_concrete_TypeRef()) };
        if status != 0 {
            return Err(Error {
                detail: Some(format!("LSSetDefaultHandlerForURLScheme: {status}")),
                ..Error::new("links.refused", "macOS did not allow it. Choose this app in Mail, under Settings, General.")
            });
        }
    }
    Ok(())
}
#[cfg(not(target_os = "macos"))]
#[cfg(not(target_os = "android"))]
pub fn open_links_here(_: &str, _: &[&str]) -> Result<()> {
    Err(Error::new("links.refused", "This only works on a Mac."))
}
