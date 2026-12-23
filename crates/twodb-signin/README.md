# twodb-signin

Signing in: with a passkey, a login provider or a recovery code. Apps then get their keys, and a browser gets a cookie for the hub. The page itself is part of [the hub](../../webapp/twodb-hub/README.md); this is what it talks to. Who may do what is decided by [twodb-identity](../twodb-identity/README.md).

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
- At the provider, enter `https://twodb.example.com/api/auth/callback/<id>` as the address to return to. Anything that speaks OpenID Connect works; `issuer` must be exactly what the provider calls itself.
- This only signs people in. It gives no access to their mail or calendar.

## For apps

1. Make a random `verifier` and `state`. Open this in the **browser of the system**, because Google refuses to work inside apps:

   ```text
   https://twodb.example.com/sign-in
     ?app=twodb://signed-in        one of `apps`, exactly
     &challenge=<..>               SHA-256 of the verifier, as base64url without =
     &state=<..>
     &name=Asha's phone            shown to the user
     &device=<..>                  optional: the device id from last time, to keep it
   ```

2. The user signs in and picks workspaces. The browser opens `twodb://signed-in?code=<..>&state=<..>`. Check the state.
3. Within a minute, send `{"code", "verifier"}` to `POST /api/auth/token`:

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

## For the hub

| Address below `/api/auth` | Does |
|---|---|
| `POST /begin` | Starts, with a cookie for 10 minutes. `{"link": true}` adds a way to sign in to the account that is signed in |
| `GET /state` | What to show |
| `POST /enter` | Afterwards: signs in to the hub |
| `POST /leave` | Signs out. `{"everywhere": true}` for all browsers of the user |

- The hub's cookie is `HttpOnly` and `SameSite=Strict`, so no script can read it and no other site can use it. The server keeps only its hash.
- It ends an hour after it was last used, and 12 hours after signing in.
- It counts only together with an `Origin` that is `public_url`.

## Without the browser

| Step | Who | How |
|---|---|---|
| Ask for a code | New device | `POST /api/auth/pair` with `{"name"}` gives `code`, `secret` and `expires` |
| Show `code` | New device | Never show `secret` |
| Allow it | An app that is signed in | `identity.preview_pairing`, then `approve_pairing` |
| Fetch the key | New device | `POST /api/auth/pair/key` with `{"secret"}` every few seconds; `null` until it is allowed |

Errors are `{"code", "message"}` with status 400, or 500 if it is the server's fault.

## How it is protected

- A passkey needs the user's finger, face or PIN, and each question can be answered once.
- Login providers: PKCE, `state` and `nonce`; signature, issuer, audience and expiry of the token are checked. An email address only counts if the provider has verified it.
- The code for the app works once, for one minute, and only together with the `verifier`.
- Other websites cannot send anything to the page, show it in a frame, or run code in it.
- Everything unfinished is kept in memory for 10 minutes. After a restart, people start again.

This crate does not limit the number of requests; [twodb-server](../twodb-server/README.md#limits) does.

## Tests

They use a passkey made in software and a made-up login provider. The pages are tested in [twodb-server](../twodb-server/README.md#tests).
