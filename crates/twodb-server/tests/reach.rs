//! What the settings say reaches the plugins.
mod common;
use axum::Router;
use common::{answer, login, settings};
use serde_json::{Value, json};
use std::{collections::HashMap, path::Path};
use tokio::{net::TcpListener, sync::oneshot};
use twodb_identity::Ticket;
use twodb_kernel::Builder;
use twodb_sdk::{UploadLink, host, prelude::*};
use twodb_server::Server;

mod vault_api {
    use twodb_contract::prelude::*;
    contract!("vault", methods = [Set, Get, Upload], tables = [ScanRow]);
    #[method("vault.set", public)]
    pub struct Set {
        pub value: String,
    }
    impl Returns for Set {
        type Output = ();
        type Error = Error;
    }
    #[method("vault.get", public)]
    pub struct Get;
    impl Returns for Get {
        type Output = Option<String>;
        type Error = Error;
    }
    /// Gives the address to upload to.
    #[method("vault.upload", public)]
    pub struct Upload {
        pub size: u64,
    }
    impl Returns for Upload {
        type Output = String;
        type Error = Error;
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct ScanRow {
        pub id: Id<ScanRow>,
        pub user_id: UserId,
        pub scan: FileId,
    }
}
use vault_api::{Get, ScanRow, Set, Upload};

twodb_sdk::plugin!(Vault, inline = "id = 'vault'\nversion = '0.1.0'\ncapabilities = ['db', 'blob', 'kv.encrypted']\nscope.spaces = 'none'");
impl Plugin for Vault {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Self>, s: Set| cx.encrypted_kv().set("x", &s.value).await);
        r.method(async |cx: Cx<Self>, _: Get| Ok(cx.encrypted_kv().get::<String>("x").await?.map(Secret::into_revealed)));
        r.method(upload);
    }
}
async fn upload(cx: Cx<Vault>, u: Upload) -> Result<String> {
    let row = ScanRow { id: Id::new(), user_id: cx.user()?, scan: FileId::new() };
    cx.db().insert(&row).await?;
    let link: UploadLink = cx.files().upload_link(&row, row.scan, u.size, "image/png").await?;
    Ok(link.url)
}
fn vault(k: Builder<host::Server>) -> Builder<host::Server> {
    k.plugin::<Vault>()
}

/// A bucket "files" with nothing in it.
async fn storage() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let empty = r#"<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>files</Name><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>"#;
    let app = Router::new().route("/files", axum::routing::get(move || async move { empty })).route("/files/", axum::routing::get(move || async move { empty }));
    tokio::spawn(async move { axum::serve(listener, app).await });
    address
}

/// The one before may still be finishing something in this process.
async fn open(folder: &Path, port: u16, more: &[(&str, &str)]) -> Server {
    for _ in 0..500 {
        match Server::new(settings(folder, port, more), vault).await {
            Err(e) if e[0].contains("another server") => tokio::time::sleep(std::time::Duration::from_millis(10)).await,
            r => return r.unwrap_or_else(|e| panic!("{e:?}")),
        }
    }
    panic!("the folder is still used");
}

/// Starts a server, makes some calls, and stops it.
async fn calls(folder: &Path, more: &[(&str, &str)], key: &mut String, calls: &[(&str, Value)]) -> Vec<Result<Value, String>> {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = open(folder, port, more).await;
    if key.is_empty() {
        let i = server.identity();
        let root = i.sign_in(login("root"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
        *key = i.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0).key;
    }
    let (stop, stopped) = oneshot::channel::<()>();
    let task = tokio::spawn(async move { server.run(listener, async { drop(stopped.await) }).await.unwrap() });
    let mut replies = vec![];
    for (method, params) in calls {
        let r = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        let r = reqwest::Client::new().post(format!("http://localhost:{port}/api/rpc")).header("authorization", format!("Bearer {key}")).body(r.to_string()).send();
        replies.push(answer(serde_json::from_str(&r.await.unwrap().text().await.unwrap()).unwrap()));
    }
    stop.send(()).unwrap();
    task.await.unwrap();
    replies
}

#[tokio::test(flavor = "multi_thread")]
async fn files_keys_and_time_zone() {
    let folder = tempfile::tempdir().unwrap();
    let s3 = storage().await;
    let s3: HashMap<&str, &str> = [
        ("TWODB_S3_ENDPOINT", &*s3), ("TWODB_S3_PUBLIC_ENDPOINT", "https://s3.example.com"), ("TWODB_S3_BUCKET", "files"),
        ("TWODB_S3_ACCESS_KEY", "a"), ("TWODB_S3_SECRET_KEY", "b"), ("TWODB_MAX_FILE_BYTES", "100"), ("TWODB_MAX_WORKSPACE_BYTES", "150"),
    ].into();
    let with = |more: &[(&'static str, &'static str)]| {
        let mut all = s3.clone();
        all.extend(more.iter().copied());
        all.into_iter().collect::<Vec<_>>()
    };
    for (name, value, wanted) in [("TWODB_S3_BUCKET", "missing", "file storage"), ("TWODB_TIME_ZONE", "Mars/Base", "Mars/Base")] {
        let e = Server::new(settings(folder.path(), 1, &with(&[(name, value)])), vault).await.err().unwrap();
        assert!(e[0].contains(wanted), "{e:?}");
    }
    let e = Server::new(settings(folder.path(), 1, &[]), vault).await.err().unwrap();
    assert!(e[0].contains("file"), "a plugin that needs files, and no storage: {e:?}");

    let mut key = String::new();
    let size = |n: u64| ("vault.upload", json!({ "size": n }));
    let r = calls(folder.path(), &with(&[]), &mut key, &[("vault.set", json!({ "value": "secret" })), size(101), size(100), size(51), size(50)]).await;
    assert_eq!(r[0], Ok(Value::Null));
    assert_eq!(r[1], Err("file.too_large".into()));
    assert!(r[2].as_ref().unwrap().as_str().unwrap().starts_with("https://s3.example.com/files/"), "{r:?}");
    assert_eq!(r[3], Err("storage_full".into()));
    assert!(r[4].is_ok());

    // Another master key. The old one is needed only once.
    let (new, old) = ("cd".repeat(32).leak() as &str, "ab".repeat(32).leak() as &str);
    let get = [("vault.get", Value::Null)];
    // It does not run, so only the start can have done it.
    drop(open(folder.path(), 1, &with(&[("TWODB_MASTER_KEY", new), ("TWODB_OLD_MASTER_KEY", old)])).await);
    assert_eq!(calls(folder.path(), &with(&[("TWODB_MASTER_KEY", new)]), &mut key, &get).await, [Ok(json!("secret"))]);
}
