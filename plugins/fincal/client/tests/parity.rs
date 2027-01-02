//! End-to-end native workspace test: pairing, offline mutation, sync, persistence and JSON parity.
use fincal::Fincal as ServerPlugin;
use fincal_api::*;
use fincal_client::{Fincal, Workspace};
use serde_json::json;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tempfile::TempDir;
use tokio::{net::TcpListener, sync::oneshot};
use twodb_client::{Client, MemorySecrets, Settings, Waits};
use twodb_contract::{Id, Request, UserId};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_server::Server;

struct Running {
    server: Server,
    root: SignIn,
    url: String,
    _folder: TempDir,
    _stop: oneshot::Sender<()>,
    storage: std::process::Child,
    _storage_folder: TempDir,
}
async fn start() -> Option<Running> {
    use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
    use std::process::{Command, Stdio};
    let program = std::env::var("RUSTFS").unwrap_or("rustfs".into());
    let storage_folder = tempfile::tempdir().unwrap();
    let storage_port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = match Command::new(&program)
        .args([
            "server",
            "--address",
            &format!("127.0.0.1:{storage_port}"),
            "--access-key",
            "test-access",
            "--secret-key",
            "test-secret-key",
        ])
        .arg(storage_folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => {
            assert!(std::env::var("RUSTFS").is_err(), "{program}: {error}");
            eprintln!("SKIPPED: rustfs is not installed");
            return None;
        }
    };
    let endpoint = format!("http://127.0.0.1:{storage_port}");
    let bucket = Bucket::new(endpoint.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    for attempt in 0..600 {
        if reqwest::Client::new()
            .put(bucket.create_bucket(&credentials).sign(Duration::from_secs(60)))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            break;
        }
        assert!(attempt < 599, "rustfs did not start");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://localhost:{}", listener.local_addr().unwrap().port());
    let vars: HashMap<_, _> = [
        ("TWODB_DATA_DIR", folder.path().to_str().unwrap().to_string()),
        ("TWODB_PUBLIC_URL", url.clone()),
        ("TWODB_MASTER_KEY", "ab".repeat(32)),
        ("ALLOW_REGISTRATION", "true".into()),
        ("TWODB_S3_ENDPOINT", endpoint.clone()),
        ("TWODB_S3_PUBLIC_ENDPOINT", endpoint),
        ("TWODB_S3_BUCKET", "files".into()),
        ("TWODB_S3_ACCESS_KEY", "test-access".into()),
        ("TWODB_S3_SECRET_KEY", "test-secret-key".into()),
        ("TWODB_PRIVATE_HOSTS", "127.0.0.1".into()),
    ]
    .into_iter()
    .collect();
    let settings = twodb_server::Settings::read(|key| vars.get(key).cloned()).unwrap();
    let server = Server::new(settings, |k| k.plugin::<ServerPlugin>()).await.unwrap();
    let identity = server.identity();
    let root = identity
        .sign_in(
            Login { provider: "test".into(), subject: "asha".into(), name: "Asha".into(), verified_email: None, passkey: None },
            Ticket::Setup(identity.setup_code().await.unwrap().unwrap()),
        )
        .await
        .unwrap();
    let (stop, stopped) = oneshot::channel();
    let running = server.clone();
    tokio::spawn(async move { running.run(listener, async { drop(stopped.await) }).await.unwrap() });
    Some(Running { server, root, url, _folder: folder, _stop: stop, storage: child, _storage_folder: storage_folder })
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.storage.kill();
        let _ = self.storage.wait();
    }
}
async fn pair(running: &Running) -> (Client, Workspace, TempDir) {
    let folder = tempfile::tempdir().unwrap();
    let mut settings = fincal_client::settings(Settings::new(folder.path(), Arc::new(MemorySecrets::default()), "twodb://signed-in"));
    settings.timing.waits = Waits {
        after_edit: Duration::from_secs(3600),
        in_front: Duration::from_secs(3600),
        behind: None,
        after_failure: Duration::from_secs(3600),
    };
    let client = Client::open(settings).await.unwrap();
    let pairing = client.start_pairing(&running.url, "Android test").await.unwrap();
    let identity = running.server.identity();
    let key = identity.add_device(&running.root.account, None, "Hub", &[running.root.open]).await.unwrap().remove(0).key;
    identity.approve_pairing(&identity.check_key(&key).await.unwrap(), &pairing.code).await.unwrap();
    let workspace = client.workspace(client.finish_pairing(&pairing).await.unwrap().unwrap()).await.unwrap();
    workspace.sync_now().await.unwrap();
    (client, workspace, folder)
}
fn account(owner: UserId) -> AccountRow {
    AccountRow {
        id: Id::new(),
        owner_id: owner,
        holder: None,
        name: "Offline Bank".into(),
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
    }
}
fn transaction(account: Id<AccountRow>, amount: i64) -> TransactionRow {
    TransactionRow {
        id: Id::new(),
        account_id: account,
        kind: "expense".into(),
        amount,
        day: "2026-01-03".into(),
        payee_id: None,
        category_id: None,
        to_account_id: None,
        accepted: false,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        note: "offline".into(),
        method: "upi".into(),
        reference: None,
        repeat_id: None,
        created_at: 1,
        edited_at: 1,
    }
}
#[tokio::test]
async fn offline_client_and_server_have_the_same_answers() {
    let Some(running) = start().await else {
        return;
    };
    let (client, workspace, folder) = pair(&running).await;
    let local = Fincal::new(workspace.clone());
    let owner = running.root.account.user();
    local.save_account(SaveAccount { account: account(owner) }).await.unwrap();
    let account = local.accounts(ListAccounts { who: Who::Household, archived: false }).await.unwrap().remove(0).account;
    local
        .save_transaction(SaveTransaction {
            transaction: transaction(account.id, 1_250),
            payee: Some("Offline Shop".into()),
            tags: vec!["one".into()],
            fields: vec![],
        })
        .await
        .unwrap();
    let offline_page = local.transactions(ListTransactions { filter: Filter::default(), after: None, count: 0 }).await.unwrap();
    assert_eq!((offline_page.spent, offline_page.transactions.len()), (1_250, 1));
    assert_eq!(local.accounts(ListAccounts { who: Who::Household, archived: false }).await.unwrap()[0].balance, 98_750);
    workspace.sync_now().await.unwrap();
    for (method, params) in [
        (Start::NAME, json!({})),
        (ListAccounts::NAME, serde_json::to_value(ListAccounts { who: Who::Household, archived: false }).unwrap()),
        (ListTransactions::NAME, serde_json::to_value(ListTransactions { filter: Filter::default(), after: None, count: 0 }).unwrap()),
        (
            CalculateFinance::NAME,
            serde_json::to_value(CalculateFinance {
                name: "cagr".into(),
                input: CalculatorInput { principal: 100_000, current: 200_000, years: 1, ..Default::default() },
            })
            .unwrap(),
        ),
    ] {
        let server = running
            .server
            .kernel()
            .call_from_outside(twodb_kernel::OutsideCall {
                signed_in: twodb_kernel::SignedIn::User(owner),
                workspace: running.root.open,
                spaces: vec![],
                method: method.into(),
                params: params.clone(),
            })
            .await
            .unwrap();
        let local = local.call_json(method, params).await.unwrap();
        assert_eq!(local, server, "{method}");
    }
    drop(local);
    client.close();
    drop(client);
    // The database was really on disk, not an in-memory test double.
    assert!(folder.path().read_dir().unwrap().count() > 0);
}
