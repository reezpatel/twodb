//! The client for servers with an address. If it may not reach the private network, that is checked for each address it connects to.
use reqwest::{Client, Url, redirect::Policy};
use std::time::Duration;
use twodb_http::Http;

/// An error is for the user, and never repeats the address: a key can be in it.
pub fn client(url: &str, private: bool) -> Result<Client, String> {
    let wrong = || "its address is wrong. It must start with https:// or http://".to_owned();
    let parsed = Url::parse(url).map_err(|_| wrong())?;
    if !["http", "https"].contains(&parsed.scheme()) || parsed.host().is_none() {
        return Err(wrong());
    }
    if !private {
        // The same client that `fetch` uses then: it looks up names itself and refuses private addresses.
        let request = Http::new(&[]).and_then(|h| h.get(url));
        return request.map(|r| r.build_split().0).map_err(|e| match e.code.as_ref() {
            "address.private" => "its address is in the private network, which is not allowed here".into(),
            _ => wrong(),
        });
    }
    // A redirect could lead the headers with their keys elsewhere.
    let c = Client::builder().redirect(Policy::none()).connect_timeout(Duration::from_secs(10)).pool_max_idle_per_host(0);
    c.build().map_err(|_| "a connection could not be prepared".into())
}
