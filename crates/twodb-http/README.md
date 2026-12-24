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

## Other connections

`Connector` connects to servers that do not speak HTTP, such as mail servers, with the same rules for addresses.

```rust,no_run
# async fn f() -> twodb_contract::Result<()> {
let connector = twodb_http::Connector::new(&[])?;
let encrypted = connector.tls("imap.example.com", 993).await?;

// Or encrypted later (STARTTLS), once the server agreed to it.
let stream = connector.plain("smtp.example.com", 587).await?;
let encrypted = connector.upgrade(stream, "smtp.example.com").await?;
# Ok(()) }
```

- A stream is a `Box<dyn Stream>`: `AsyncRead` and `AsyncWrite` of tokio.
- The certificate must be a public one for this host. An allowed host may have its own, as Proton Bridge does: the error `certificate.unknown` then has its SHA-256 `fingerprint` in `data`, and `connector.accept(host, fingerprint)?` gives a connector that accepts exactly this one from this host.
- Looking up the name, connecting and the start of the encryption may take 10 seconds each. Reading and writing have no limit, so set one.

| Error | Means |
|---|---|
| `address.invalid`, `address.private` | Not the name of a server, or one in the own network |
| `certificate.not_allowed`, `certificate.fingerprint` | From `accept`: the host is not an allowed one, or this is not a SHA-256 fingerprint |
| `connection.failed` | Not found, or no answer |
| `connection.not_encrypted` | An answer, but not TLS |
| `certificate.unknown` | Another name, too old, or made by the server itself |
