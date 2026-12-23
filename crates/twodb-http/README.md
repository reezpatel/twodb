# twodb-http

Requests to other servers. Plugins get it as `cx.http()`, with the capability `http.fetch`.

```rust
# async fn f() -> twodb_contract::Result<()> {
let http = twodb_http::Http::new(&[])?;
let reply = http.get("https://example.com/models")?.bearer_auth("key").send().await;
# Ok(()) }
```

The result is a `reqwest::RequestBuilder`.

- **Addresses of the own network are refused**, because users can enter addresses: `localhost`, private networks, NetBird and Tailscale (`100.64.0.0/10`), and cloud metadata. A name is checked when it is looked up, so it cannot change in between.
- The server's setting `TWODB_PRIVATE_HOSTS` allows some hosts, e.g. for an own Ollama.
- Redirects are not followed, as they could lead there or take a key along.
- Connecting may take 10 seconds. There is no other time limit, so set one with `.timeout(..)` unless the reply is a stream.
