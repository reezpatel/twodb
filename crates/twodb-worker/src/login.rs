//! For a machine without a screen: signs in the worker that is running there.
use serde_json::{Value, json};
use std::{fs, path::Path, time::Duration};
use twodb_contract::Request;
use worker_api::{HubCode, HubState, ReadHub, SignInHub, SignOutHub};
use worker_client::{Connection, Place, open};

const LOOK: Duration = Duration::from_secs(2);

fn run<T>(work: impl Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?.block_on(work)
}
/// The worker with this data, on this machine.
async fn connect(data: &Path) -> Result<Connection, String> {
    let read = |name: &str| fs::read_to_string(data.join(name)).map(|t| t.trim().to_string());
    let (Ok(address), Ok(key)) = (read("address"), read("key")) else { return Err(format!("No worker is running with the data in {}.", data.display())) };
    open(&Place::Here { address, key }, None, "Command line").await.map(|c| c.0).map_err(|e| e.message.into_owned())
}
async fn call<M: Request>(c: &mut Connection, q: M) -> Result<Value, String> {
    let m = json!({ "jsonrpc": "2.0", "id": 1, "method": M::NAME, "params": serde_json::to_value(q).map_err(|e| e.to_string())? });
    let gone = || "The worker has ended.".to_string();
    if !c.sender().send(m.to_string()).await {
        return Err(gone());
    }
    let mut reply: Value = serde_json::from_str(&c.next().await.ok_or_else(gone)?).map_err(|e| e.to_string())?;
    if let Some(e) = reply.get("error") {
        // The reason, if there is one: the message alone only says that something is wrong.
        let why = e["data"]["data"]["why"].as_str().or(e["message"].as_str());
        return Err(why.unwrap_or("It did not work.").to_string());
    }
    Ok(reply["result"].take())
}
async fn state(c: &mut Connection) -> Result<HubState, String> {
    serde_json::from_value(call(c, ReadHub).await?).map_err(|e| e.to_string())
}
fn told(s: &HubState) -> Option<String> {
    s.home.as_ref().map(|h| format!("Signed in to {} as {}, workspace {}.", h.server, h.user_name, h.workspace_name))
}

pub fn login(data: &Path, server: &str) -> Result<(), String> {
    run(async {
        let mut c = connect(data).await?;
        if let Some(t) = told(&state(&mut c).await?) {
            return Err(format!("{t} Use `twodb-worker logout` first."));
        }
        let code: HubCode = serde_json::from_value(call(&mut c, SignInHub { server: server.into() }).await?).map_err(|e| e.to_string())?;
        println!("Open {server} in a browser. In your account, choose “Enter a code” beside Devices, and enter this one:\n\n    {}\n\nWaiting ..", code.code);
        loop {
            tokio::time::sleep(LOOK).await;
            let s = state(&mut c).await?;
            // The names come with the first sync.
            if let Some(t) = told(&s).filter(|_| s.home.as_ref().is_some_and(|h| h.synced.is_some())) {
                println!("{t}");
                return Ok(());
            }
            if let (None, None) = (&s.code, &s.home) {
                return Err(s.problem.unwrap_or_else(|| "The code was not allowed.".into()));
            }
        }
    })
}
pub fn logout(data: &Path) -> Result<(), String> {
    run(async {
        call(&mut connect(data).await?, SignOutHub).await?;
        println!("Signed out. Its sessions stay on this machine.");
        Ok(())
    })
}
pub fn status(data: &Path) -> Result<(), String> {
    run(async {
        let s = state(&mut connect(data).await?).await?;
        println!("It is running. {}", told(&s).unwrap_or_else(|| "It is not signed in to a server.".into()));
        if let Some(p) = s.problem.or(s.home.and_then(|h| h.problem)) {
            println!("{p}");
        }
        Ok(())
    })
}
