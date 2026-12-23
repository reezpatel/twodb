//! The page in a real browser. Needs Node.js, and `CHROMIUM` with the path of the browser.
mod common;

#[tokio::test(flavor = "multi_thread")]
async fn the_page_in_a_browser() {
    if std::env::var_os("CHROMIUM").is_none() {
        eprintln!("skipped: CHROMIUM is not set");
        return;
    }
    let s = common::server("false").await;
    let start = format!("{}/auth/sign-in?app=twodb://signed-in&state=xyz&name=Phone&challenge={}", s.url, common::challenge("x"));
    // Removed at the end; it does not matter if the browser still writes something.
    let folder = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/browser.mjs")).env("URL_START", start)
        .env("FOLDER", folder.path())
        .env("SETUP", s.identity.setup_code().await.unwrap().unwrap());
    assert!(test.status().await.unwrap().success());
}
