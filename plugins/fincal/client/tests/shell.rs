//! The same opaque file handles used by the React host and the native app shell.
#[path = "app/shell_common.rs"]
mod common;
#[path = "app/files.rs"]
mod files;
use common::*;
use fincal_api::*;
use serde_json::{Value, json};
use std::sync::Arc;
use twodb_app::{
    App, Device as ShellDevice, Kind, Pending, Plugin, System,
    client::{HomeId, MemorySecrets, Secrets, Workspace},
};
use twodb_contract::{FileId, Id, Result, SpaceId};

struct Here(Workspace);
impl Plugin for Here {
    fn workspace(&self) -> &Workspace {
        &self.0
    }
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        let client = fincal_client::Fincal::new(self.0.clone());
        Box::pin(async move { client.call_json_in(method, params, spaces).await })
    }
}
const ALL: &[&str] =
    &["fincal__account", "fincal__transaction", "fincal__transaction_tag", "fincal__transaction_field", "fincal__transaction_file"];
const KIND: Kind = Kind {
    plugin: "fincal",
    name: "Fincal test shell",
    link: "twodb-fincal://signed-in",
    links: &[],
    areas: &[("fincal", ALL)],
    settings: fincal_client::settings,
    open: |workspace| Arc::new(Here(workspace)),
};
struct Silent;
impl System for Silent {
    fn tell(&self, _: twodb_app::Event) {}
    fn notify(&self, _: &str, _: &str) {}
    fn badge(&self, _: u32) {}
}
struct Phone {
    dir: tempfile::TempDir,
    secrets: Arc<dyn Secrets>,
}
impl Phone {
    fn new() -> Self {
        Self { dir: tempfile::tempdir().unwrap(), secrets: Arc::new(MemorySecrets::default()) }
    }
    async fn open(&self, s: &Running) -> (App, HomeId) {
        let device = ShellDevice {
            name: "Android shell test".into(),
            folder: self.dir.path().join("app"),
            downloads: self.dir.path().join("Downloads"),
            secrets: self.secrets.clone(),
        };
        let app = App::open(KIND, device, Arc::new(Silent)).await.unwrap();
        let home = if let Some(home) = app.homes().await.first().map(|h| h.id) {
            home
        } else {
            let code = app.sign_in_with_code(&s.url).await.unwrap();
            let identity = s.server.identity();
            identity.approve_pairing(&identity.check_key(&s.asha.key).await.unwrap(), &code).await.unwrap();
            tokio::time::timeout(std::time::Duration::from_secs(10), async {
                loop {
                    if let Some(home) = app.homes().await.first().map(|h| h.id) {
                        break home;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
            })
            .await
            .unwrap()
        };
        app.sync_now(home).await.unwrap();
        (app, home)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn react_upload_handle_queues_an_encrypted_file_across_restart_and_devices() {
    let Some((_storage, s)) = files::storage().await else { return };
    let phone = Phone::new();
    let (app, home) = phone.open(&s).await;
    let account = AccountRow {
        id: Id::new(),
        owner_id: s.asha.id,
        holder: None,
        name: "Phone bank".into(),
        kind: "bank".into(),
        institution: String::new(),
        color: "#112233".into(),
        opening: 100_000,
        opened_on: "2026-01-01".into(),
        credit_limit: None,
        statement_day: None,
        due_day: None,
        in_net_worth: true,
        place: "a0".into(),
        archived: false,
    };
    app.call(home, "fincal.account.save", serde_json::to_value(SaveAccount { account: account.clone() }).unwrap(), &[]).await.unwrap();
    app.sync_now(home).await.unwrap();
    let other = Device::new(&s, &s.asha).await;
    other.sync().await;
    s.net.set(Mode::Off);
    let transaction = TransactionRow {
        id: Id::new(),
        account_id: account.id,
        kind: "expense".into(),
        amount: 1250,
        day: "2026-01-10".into(),
        payee_id: None,
        category_id: None,
        to_account_id: None,
        accepted: false,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        note: "native receipt".into(),
        method: "upi".into(),
        reference: None,
        repeat_id: None,
        created_at: 1,
        edited_at: 1,
    };
    let saved: TransactionInfo = serde_json::from_value(
        app.call(
            home,
            "fincal.transaction.save",
            serde_json::to_value(SaveTransaction { transaction, payee: Some("Phone shop".into()), tags: vec![], fields: vec![] }).unwrap(),
            &[],
        )
        .await
        .unwrap(),
    )
    .unwrap();
    let text = b"a receipt from the Android UI".to_vec();
    let row = TransactionFileRow {
        transaction_id: saved.transaction.id,
        id: Id::new(),
        name: "receipt.txt".into(),
        kind: "text/plain".into(),
        size: text.len() as i64,
        file: Some(FileId::new()),
    };
    let place = json!({ "table": "fincal__transaction_file", "key": [row.transaction_id, row.id], "file": row.file, "kind": row.kind, "size": row.size });
    app.call(home, "fincal.transaction.attach", serde_json::to_value(Attach { file: row.clone(), remove: false }).unwrap(), &[])
        .await
        .unwrap();
    let link = app.call(home, "kernel.file.upload_link", place.clone(), &[]).await.unwrap()["url"].as_str().unwrap().to_owned();
    assert!(link.starts_with("new:"), "the page gets a local handle, never an S3 URL");
    app.write_file(home, &link, text.clone()).await.unwrap();
    app.call(home, "kernel.file.finish", place, &[]).await.unwrap();
    let state = app.sync_state(home).await.unwrap();
    assert!(state.unsent || state.files_waiting > 0, "the row and file must await synchronization: {state:?}");
    app.close();
    drop(app);
    s.net.set(Mode::Works);
    let (app, home) = phone.open(&s).await;
    app.sync_now(home).await.unwrap();
    other.sync().await;
    assert_eq!(other.rows::<TransactionFileRow>(), vec![row.clone()]);
    assert_eq!(files::read_file(&other, &row).await, text);
}
