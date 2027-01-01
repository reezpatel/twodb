//! The exact shared shell commands an app may put in its own app-manifest.
//!
//! `window::commands::all` dispatches these same identifiers. This module has no
//! Tauri dependency, so a `build.rs` can generate the matching `allow-$command`
//! permissions without building the application twice.
pub const COMMANDS: &[&str] = &[
    "about",
    "homes",
    "sign_in",
    "sign_in_with_code",
    "hub_accounts",
    "sign_in_with_hub",
    "stop_signing_in",
    "sign_out",
    "call",
    "call_file",
    "sync_state",
    "sync_now",
    "refused",
    "dismiss_refused",
    "send_files_again",
    "read_file",
    "read_asset",
    "save_file",
    "save_data",
    "print_page",
    "show_file",
    "write_file",
    "open_page",
    "take_news",
    "remember_workspace",
    "forget_workspace",
    "open_links_here",
    "quit",
];
