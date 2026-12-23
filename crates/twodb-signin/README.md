# twodb-signin

The sign-in page: the only TwoDB screen in a browser. People sign in here with a passkey or a login provider, and their app then gets its keys. Who may do what is decided by [twodb-identity](../twodb-identity/README.md).

```rust
use std::sync::Arc;
use twodb_identity::Identity;
use twodb_signin::{Provider, Settings, SignInError, SignInPage, routes};

fn pages(identity: Identity) -> Result<axum::Router, SignInError> {
    let settings = Settings {
        public_url: "https://twodb.example.com".into(),
        providers: vec![
            Provider::google("client id", "client secret"),
            Provider {
                id: "pocket".into(),
                name: "Pocket ID".into(),
                issuer: "https://id.example.com".into(),
                client_id: "client id".into(),
                client_secret: "client secret".into(),
            },
        ],
        apps: vec!["twodb://signed-in".into()],
    };
    Ok(routes(Arc::new(SignInPage::new(identity, settings)?)))
}
```

- Put HTTPS in front of it. Plain `http` works only for `localhost`.
- **Passkeys belong to the name in `public_url`.** If it changes, they stop working.
- At the provider, enter `https://twodb.example.com/auth/callback/<id>` as the address to return to. Anything that speaks OpenID Connect works; `issuer` must be exactly what the provider calls itself.
- This only signs people in. It gives no access to their mail or calendar.

## For apps

1. Make a random `verifier` and `state`. Open this in the **browser of the system**, because Google refuses to work inside apps:

   ```text
   https://twodb.example.com/auth/sign-in
     ?app=twodb://signed-in        one of `apps`, exactly
     &challenge=<..>               SHA-256 of the verifier, as base64url without =
     &state=<..>
     &name=Asha's phone            shown to the user
     &device=<..>                  optional: the device id from last time, to keep it
   ```

2. The user signs in and picks workspaces. The browser opens `twodb://signed-in?code=<..>&state=<..>`. Check the state.
3. Within a minute, send `{"code", "verifier"}` to `POST /auth/token`:

   ```json
   {
     "user": { "id": "..", "name": "Asha", "super_admin": false },
     "device": "..",
     "keys": [{ "workspace": "..", "key": "tdb_.." }],
     "open": "..",
     "session": ".."
   }
   ```

   Keep the keys in the keychain. `session` is for account and server settings: it lasts 10 minutes and must stay in memory.

An invite is a link to the same page with `#invite=<code>` at the end.

### Without the browser

| Step | Who | How |
|---|---|---|
| Ask for a code | New device | `POST /auth/pair` with `{"name"}` gives `code`, `secret` and `expires` |
| Show `code` | New device | Never show `secret` |
| Allow it | An app that is signed in | `identity.preview_pairing`, then `approve_pairing` |
| Fetch the key | New device | `POST /auth/pair/key` with `{"secret"}` every few seconds; `null` until it is allowed |

Errors are `{"code", "message"}` with status 400, or 500 if it is the server's fault.

## How it is protected

- A passkey needs the user's finger, face or PIN, and each question can be answered once.
- Login providers: PKCE, `state` and `nonce`; signature, issuer, audience and expiry of the token are checked. An email address only counts if the provider has verified it.
- The code for the app works once, for one minute, and only together with the `verifier`.
- Other websites cannot send anything to the page, show it in a frame, or run code in it.
- Everything unfinished is kept in memory for 10 minutes. After a restart, people start again.

**There is no limit on the number of requests yet.** The codes are too long to guess, but somebody could keep the page busy.

## Tests

`tests/http.rs` uses a passkey made in software and a made-up login provider. The page itself is tested in a real browser, if there is one:

```sh
CHROMIUM=$(which chromium) cargo test -p twodb-signin --test browser
```
