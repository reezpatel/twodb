# Engage

Engage combines Space-scoped mail, calendar, and contacts in one Console plugin.

- **TwoDB / IMAP accounts:** read-only INBOX verification and latest-100 message sync. SMTP is intentionally not used.
- **Gmail accounts:** Google OAuth with full Gmail, Calendar, and Contacts scopes for future write features, encrypted offline tokens, and manual sync. Current provider behavior remains read-only.
- **Folders:** TwoDB-owned local folders only. Provider folders and Gmail labels are not synchronized.
- **Contacts:** local account-associated CRUD only; no Google People API.
- **External content:** no send, reply, provider message mutation, event mutation, or invitation response RPCs.

## Google OAuth operator setup

1. In Google Cloud, enable **Gmail API**, **Google Calendar API**, and **People API**.
2. Configure the OAuth consent screen and add the full provider scopes. These permissions are requested for future write features; Engage currently performs only read operations:
   - `https://mail.google.com/` (full Gmail access)
   - `https://www.googleapis.com/auth/calendar` (full Calendar access)
   - `https://www.googleapis.com/auth/contacts` (full Contacts access)
   - OpenID `openid` and `email` are also requested for verified account identity.
3. Create a **Web application** OAuth client. Add an authorized redirect URI such as `https://console.example.com/engage/oauth/callback`. Engage currently uses manual callback completion: after Google redirects, copy the full URL from the browser into Engage Settings. The URI does not need a special Console backend route, but its origin and path must exactly match the configured value.
4. As a Console superadmin, open **Engage → Settings → Google OAuth** and enter the client ID, client secret, and redirect URL. Saving uses Engage's **plugin-scoped Console secure store** under these exact names:
   - `google-client-id`
   - `google-client-secret`
   - `google-redirect-url` (optional when Console has a public site URL; defaults to `<site-url>/engage/oauth/callback`)

Plugin workers deliberately do not inherit arbitrary Console environment variables. Do not put the client secret in `plugin.json`, UI code, deployment manifests, or git. The Settings RPC writes through Console's keyring/secret-store tooling with `workspace_id = ''`; values are encrypted with scopes `secret:engage::google-client-id`, `secret:engage::google-client-secret`, and `secret:engage::google-redirect-url`. The client secret is write-only: status responses return only `hasClientSecret`, never its value.

For an unverified/testing Google consent screen, add each test Google user explicitly. Production use of sensitive/restricted scopes may require Google OAuth verification. Use separate OAuth clients and redirect URIs for development, staging, and production.

## IMAP policy

The installation-wide allowlist starts empty. A Console superadmin can set exact DNS hostnames through `settings.update`; Engage persists the policy in its private data directory. Every IMAP connection is TLS-only, opens INBOX read-only, and has bounded connection/socket timeouts.

## Development

```sh
pnpm --filter @twodb/plugin-sdk... build
pnpm --filter @twodb/blocks build
pnpm --filter @twodb/plugin-engage build
pnpm --filter @twodb/plugin-engage test
ENGAGE_TEST_PG=postgres://twodb:twodb@localhost:5432/twodb \
  pnpm --filter @twodb/plugin-engage exec tsx --test src/server/service.test.ts
```

Engage is registered in the workspace, local v3 stack, and default release list. Existing TwoMail, TwoDay, and legacy TwoContacts data is not migrated.
