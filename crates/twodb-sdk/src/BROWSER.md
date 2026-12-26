# Browser file transfers

Plugins with the `http.browser` capability register `r.http_browser(handler)`. Routes are below
`/api/b/<plugin>/...`; the existing API-key-only `/api/x/<plugin>/...` is unchanged.

- **Signed-in:** the server requires the configured TwoDB `Origin`, the hub cookie and `workspace=<id>`.
  The plugin receives the verified user context, but never the ambient session cookie.
- **Public:** the URL carries `public=<ticket>&workspace=<id>`. The plugin receives no user id.
  It must verify its own scoped public grant and must not treat the request as an ordinary member call.
- Request and response bodies are streams. Handlers must enforce announced byte limits while consuming
  a body, validate range requests, recheck authorization, and avoid signed URLs/tokens in logs.

This is a transport boundary, not an authorization shortcut. A ticket binds one plugin action/resource;
it is never a workspace session. Public links cannot call ordinary RPC or mutate files.
