//! Folio in a real browser with the real plugin and a real file storage (RustFS). Several people use it at the same time, each in a
//! window with cookies of its own. Needs Node.js, `CHROMIUM` and `RUSTFS` (the programs), `axe-core` from `pnpm install`, and built
//! `webapp/twodb-hub` and `webapp/folio`. With `PICTURES`, it writes pictures of the screens there.
mod common;
mod rustfs;
use tokio::net::TcpListener;
use twodb_server::Server;

/// Each has a server of its own.
async fn in_a_browser(script: &str) {
    let (true, Ok(program)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = rustfs::storage(&program, &url).await;
    let more = [("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")];
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR"))).env("URL_START", &url).env("FOLDER", profile.path()).env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}

#[tokio::test(flavor = "multi_thread")]
async fn writing() {
    in_a_browser("folio.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn two_people() {
    in_a_browser("folio_two.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn pages_and_spaces() {
    in_a_browser("folio_pages.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn hub_sections_conversion_and_inline_databases() {
    in_a_browser("folio_hub_smoke.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn how_it_looks() {
    in_a_browser("folio_looks.mjs").await;
}
/// Making a database, all types of columns, changing them with undo, and the keyboard in the table.
#[tokio::test(flavor = "multi_thread")]
async fn databases() {
    in_a_browser("folio_db.mjs").await;
}
/// Filters, order, groups, and the five views.
#[tokio::test(flavor = "multi_thread")]
async fn views() {
    in_a_browser("folio_db_views.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn two_people_in_a_database() {
    in_a_browser("folio_db_two.mjs").await;
}
/// Wide and as on a phone, with many rows.
#[tokio::test(flavor = "multi_thread")]
async fn how_databases_look() {
    in_a_browser("folio_db_looks.mjs").await;
}
/// Relations, rollups and formulas, with two people.
#[tokio::test(flavor = "multi_thread")]
async fn linked_databases() {
    in_a_browser("folio_linked.mjs").await;
}
/// From a new space to an export that is read again.
#[tokio::test(flavor = "multi_thread")]
async fn a_whole_story() {
    in_a_browser("folio_story.mjs").await;
}
/// Columns with the mouse, colors, pictures, large pastes, and every kind of condition.
#[tokio::test(flavor = "multi_thread")]
async fn more_of_databases() {
    in_a_browser("folio_db_more.mjs").await;
}
/// The dialogs for relations, formulas, queries and exports, wide and as on a phone.
#[tokio::test(flavor = "multi_thread")]
async fn how_the_rest_looks() {
    in_a_browser("folio_more_looks.mjs").await;
}
