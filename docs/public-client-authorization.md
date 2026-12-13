# Third-party public-client authorization

Console lets native applications, browser extensions, CLIs, and local development tools request a revocable API key through user consent and **PKCE (S256)**. Client registration, client secrets, and extension IDs are not required.

This is a public-client authorization flow, not a confidential-client OAuth server. Every grant requires an authenticated workspace owner/admin to approve the application, workspace, and installed plugins. Current policy remains owner/admin-only; it does not grant arbitrary third-party applications access without user approval.

## Authorization request

Generate a random 43–128 character verifier and its base64url-encoded, unpadded SHA-256 challenge. Open the user's browser at:

```text
https://console.example/authorize?
  redirect_uri=https%3A%2F%2Fapp.example%2Fcallback&
  code_challenge=<base64url-SHA256-verifier>&
  name=My%20application&
  pluginIds=inkeep,toolkit&
  workspaceId=<optional-workspace-id>&
  state=<opaque-anti-CSRF-value>
```

- `redirect_uri` is required and may use any **HTTPS** origin/path, or **HTTP on `localhost`, `127.0.0.1`, or `[::1]`** for local development. Credential-bearing URLs, fragments, `javascript:`, `file:`, and remote HTTP are rejected.
- `name` identifies the application on the consent page.
- `pluginIds` is a comma-separated list of installed plugin IDs. It defaults to `inkeep` for backward compatibility. Users can remove unwanted plugins before approving, but cannot add uninstalled plugins.
- `workspaceId` optionally preselects a workspace where the user is owner/admin.
- `state` is returned unchanged and should be validated by the application to prevent login CSRF.
- All public clients, including the Inkeep extension, use `/authorize`. There is no plugin-specific authorization path.

Console displays the application name, exact callback, workspace, and plugin selection. The user must explicitly approve the grant.

## Authorization response and exchange

After approval, Console navigates to the exact callback with `code` and, if supplied, `state`. Codes expire after ten minutes and are single-use. Only hashes of codes and PKCE challenges are persisted.

Exchange the code within ten minutes:

```http
POST /api/public-client/exchange
Content-Type: application/json

{
  "code": "<single-use-code>",
  "codeVerifier": "<original-verifier>"
}
```

Successful response:

```json
{
  "apiKey": "twodb_sk_…",
  "pluginIds": ["inkeep", "toolkit"],
  "workspace": { "id": "workspace-id", "name": "Workspace" },
  "user": { "id": "user-id", "name": "Owner" }
}
```

The caller cannot change scope or redirect during exchange: both are bound to the stored grant. The workspace owner/admin membership is checked again at exchange. Revoking membership or removing a requested plugin causes the grant to fail.

The `/api/extension-auth/*` endpoints remain supported for the Inkeep extension. Generic clients should use `/api/public-client/*` for config, workspaces, validation, authorization and exchange. `GET /api/public-client/config` describes supported callback and PKCE behavior.

## Use the key

Send the key only to the same trusted Console over HTTPS:

```http
Authorization: Bearer twodb_sk_…
```

Keys can call only the declared `/apps/<plugin>/<path>` HTTP routes for the consented plugins, within the consented workspace. They cannot invoke arbitrary RPCs, read Console sessions, or exceed the workspace scope. Store the key in platform-appropriate secure storage, never in source code or logs. Users can revoke individual application keys in **Settings → API keys**.

## Manual integration fallback

An owner/admin can also create a workspace API key manually in Console Settings → API keys and select the desired plugins. This remains available for servers, scripts, and clients that cannot open a browser authorization flow.
