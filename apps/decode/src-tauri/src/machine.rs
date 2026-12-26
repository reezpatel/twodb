//! The worker of this machine. Only a Mac brings one; elsewhere one that runs is used.
use crate::state::App;
use decode_client::{Own, OwnState, service::{Installed, Service}};
use serde::Serialize;
use tauri::{AppHandle, State};
use twodb_client::HomeId;
use twodb_contract::{Error, Result};

#[derive(Serialize)]
pub struct Machine {
    /// `null` if this app cannot install one, or if one runs that something else has installed, such as Nix.
    installed: Option<Installed>,
    /// `null` if it does not run.
    state: Option<OwnState>,
}
fn service() -> Option<Service> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let programs = std::env::current_exe().ok()?.parent()?.to_path_buf();
    // Not while the app is being worked on.
    programs.join("twodb-worker").is_file().then(|| Service::of_this_user(programs)).flatten()
}
fn needed() -> Result<Service> {
    service().ok_or_else(|| Error::new("worker.not_included", "This app does not bring a worker."))
}

#[tauri::command]
pub async fn machine() -> Result<Machine> {
    let state = match Own::usual() {
        Some(o) => o.state().await.ok(),
        None => None,
    };
    let installed = service().map(|s| s.installed()).transpose()?;
    Ok(Machine { installed: installed.filter(|i| *i != Installed::No || state.is_none()), state })
}
/// Installs or updates it, and starts it. This interrupts its agents.
#[tauri::command]
pub async fn machine_start() -> Result<()> {
    needed()?.start().await
}
/// Until it is started again here.
#[tauri::command]
pub async fn machine_stop() -> Result<()> {
    needed()?.remove().await
}
#[tauri::command]
pub async fn machine_sign_in(app: AppHandle, state: State<'_, App>, home: HomeId) -> Result<()> {
    let d = state.home(&app, home).await?;
    Own::usual().ok_or_else(|| Error::internal("no home"))?.sign_in(d.workspace()).await.map(drop)
}
