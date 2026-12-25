//! The window and the menu bar.
use tauri::{AppHandle, Manager, Runtime, menu::{Menu, MenuItem}, tray::TrayIconBuilder};

const TRAY: &str = "main";

pub fn show<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show().and_then(|_| w.unminimize()).and_then(|_| w.set_focus());
    }
}
pub fn hide<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}
pub fn tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Decode", true, None::<&str>)?;
    // The worker is a program of its own.
    let quit = MenuItem::with_id(app, "quit", "Quit (agents go on)", true, None::<&str>)?;
    let mut t = TrayIconBuilder::with_id(TRAY).menu(&Menu::with_items(app, &[&open, &quit])?).tooltip("Decode");
    if let Some(i) = app.default_window_icon() {
        t = t.icon(i.clone());
    }
    t.on_menu_event(|app, e| match e.id().as_ref() {
        "open" => show(app),
        "quit" => app.exit(0),
        _ => {}
    })
    .build(app)
    .map(drop)
}
/// So many sessions need somebody.
pub fn badge<R: Runtime>(app: &AppHandle<R>, count: u32) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count((count > 0).then_some(count.into()));
    }
    if let Some(t) = app.tray_by_id(TRAY) {
        let _ = t.set_title((count > 0).then(|| count.to_string()));
    }
}
