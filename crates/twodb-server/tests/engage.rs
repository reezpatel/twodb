//! Engage in a real browser, with a made-up plugin behind the real server. Needs Node.js, `CHROMIUM`, and
//! built `webapp/twodb-hub` and `webapp/engage`. With `PICTURES`, it writes pictures of the screens there.
mod common;
mod made_up;
use made_up::{Engage, in_a_browser};
use twodb_contract::ContractInfo;
use twodb_kernel::Kernel;

/// The website is only there while the plugin is, and brings rules of its own.
#[tokio::test(flavor = "multi_thread")]
async fn without_the_plugin_there_is_no_engage() {
    let s = common::start(&[]).await;
    for path in ["/engage", "/engage/", "/engage/mail/inbox", "/engage/assets/x.js"] {
        let r = reqwest::get(format!("{}{path}", s.url)).await.unwrap();
        assert_eq!(r.status(), 404, "{path}");
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert!(r.text().await.unwrap().contains("not installed"), "{path}");
    }
    // The hub has no such address itself.
    assert_eq!(reqwest::get(format!("{}/engagement", s.url)).await.unwrap().headers()["content-security-policy"].to_str().unwrap().contains("connect-src 'self';"), true);
    let r = reqwest::Client::new().post(format!("{}/api/rpc", s.url)).body("{}").send().await.unwrap();
    assert_eq!(r.headers()["cache-control"], "no-store");
}

#[tokio::test(flavor = "multi_thread")]
async fn mail_and_writing() {
    in_a_browser("engage.mjs").await;
}

/// So that the made-up plugin cannot fall behind: it offers what the contract says.
#[test]
fn the_made_up_plugin_has_the_contract() {
    let contracts = Kernel::server().plugin::<Engage>().contracts();
    let expected = engage_api::Contract::METHODS.len();
    assert_eq!(contracts[0].methods.len(), expected);
}
