//! See the README. The screens call what is in `commands`, and hear of changes through events.
mod commands;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;
mod lines;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod machine;
#[cfg(target_os = "android")]
mod phone;
mod secrets;
mod state;

use state::App;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut b = tauri::Builder::default();
    #[cfg(desktop)]
    {
        // First: a second start only brings this one to the front, with the link that the browser has opened.
        b = b.plugin(tauri_plugin_single_instance::init(|app, _, _| desktop::show(app)));
    }
    b = b.plugin(tauri_plugin_deep_link::init()).plugin(tauri_plugin_notification::init()).plugin(tauri_plugin_opener::init());
    #[cfg(target_os = "android")]
    {
        b = b.plugin(phone::init());
    }
    b = b.setup(|app| {
        let handle = app.handle().clone();
        let state = tauri::async_runtime::block_on(App::open(&handle)).map_err(|e| format!("{e} {}", e.detail.as_deref().unwrap_or_default()))?;
        app.manage(state);
        app.deep_link().on_open_url({
            let handle = handle.clone();
            move |e| e.urls().iter().for_each(|u| handle.state::<App>().link(u.as_str()))
        });
        // It was started by the link.
        for u in app.deep_link().get_current().ok().flatten().into_iter().flatten() {
            handle.state::<App>().link(u.as_str());
        }
        #[cfg(target_os = "linux")]
        app.deep_link().register_all()?;
        #[cfg(desktop)]
        desktop::tray(&handle)?;
        Ok(())
    });
    #[cfg(desktop)]
    let b = b.invoke_handler(tauri::generate_handler![
        commands::homes, commands::sign_in, commands::sign_in_with_code, commands::hub_accounts, commands::sign_in_with_hub, commands::sign_out, commands::call, commands::sync_state, commands::sync_now, commands::connect, commands::editor, commands::send,
        commands::close, commands::open_page, commands::notify, commands::badge, commands::device, commands::may_notify, machine::machine, machine::machine_start, machine::machine_stop, machine::machine_sign_in
    ]);
    #[cfg(mobile)]
    let b = b.invoke_handler(tauri::generate_handler![
        commands::homes, commands::sign_in, commands::sign_in_with_code, commands::hub_accounts, commands::sign_in_with_hub, commands::sign_out, commands::call, commands::sync_state, commands::sync_now, commands::connect, commands::editor, commands::send,
        commands::close, commands::open_page, commands::notify, commands::badge, commands::device, commands::may_notify, commands::given, commands::given_file
    ]);
    let app = b.build(tauri::generate_context!()).expect("the app could not be started");
    app.run(|app, e| match e {
        RunEvent::WindowEvent { event: WindowEvent::Focused(yes), .. } => app.state::<App>().in_front(yes),
        // It goes on in the menu bar, to say when an agent needs somebody.
        #[cfg(desktop)]
        RunEvent::WindowEvent { event: WindowEvent::CloseRequested { api, .. }, .. } => {
            api.prevent_close();
            desktop::hide(app);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => desktop::show(app),
        RunEvent::Exit => app.state::<App>().client.close(),
        _ => {}
    });
}
