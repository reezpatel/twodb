# @twodb/session

What the websites of the server share: calls with the cookie of the browser session, passkeys, and "Is it you?", which some changes ask a while after signing in.

- `send(path, body)`: `/api/<path>`. `offline` if the server cannot be reached.
- `rpc(method, params, scope)`: a method. If the server wants a confirmation, it asks the user and tries again; that needs `ConfirmItIsYou` on the page. Several at once ask only once. Do not read such a method again by itself, or the question appears out of nowhere.
- `auth(step)`: the steps of signing in, below `/api/auth`.
- `ApiError.code` never changes, e.g. `session.ended`.

It is used by [twodb-hub](../twodb-hub/README.md) and [app-kit](../app-kit/README.md). It knows no methods of its own and keeps nothing in the browser.
