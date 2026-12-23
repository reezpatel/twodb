# twodb-files

Keeps the files of plugins in S3. The kernel uses it; plugins use `cx.files()`, see [twodb-sdk](../twodb-sdk/README.md#files).

```rust
use twodb_files::{S3, S3Config};

let s3 = S3::new(S3Config {
    endpoint: "http://rustfs:9000".into(), // as the server reaches it
    public_endpoint: Some("https://s3.example.com".into()), // as apps reach it
    bucket: "twodb".into(),
    region: "us-east-1".into(),
    access_key: "..".into(),
    secret_key: "..".into(),
})?;
// s3.check().await?;           fails if the bucket cannot be used
// Kernel::server().files(s3)
# Ok::<(), twodb_sdk::Error>(())
```

- The bucket must exist and should be used for nothing else. It must not be public.
- Files are at `<workspace>/<plugin>/<file>`. The original name is not part of it.
- Apps send and fetch files directly, with links signed for a short time. The bytes do not pass through the server.
- **Upload links** work for the announced size only, and only once. The app must send the headers given with the link.
- **Download links** always save the file (`attachment`), so a browser never runs an uploaded web page.
- Links never get into the log, because whoever has one can use it.

To keep files elsewhere, implement `twodb_kernel::Storage`.

## Tests

They run against a real [RustFS](https://rustfs.com) server. Without one, that test is skipped.

```sh
RUSTFS=$(nix build --no-link --print-out-paths nixpkgs#rustfs)/bin/rustfs cargo test -p twodb-files
```
