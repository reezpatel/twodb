# AGENTS.md — TwoMail plugin

TwoMail is the plugin port of `apps/twomail` (reference only). Preserve its UI and mail/delivery behavior; do not add
features to the legacy app.

## Rules

- Add/change the RPC entry in `plugin.json` and its Effect `Schema` in `src/server/domain.ts` before changing a handler.
- Every handler accepts `input: unknown`, decodes it, and derives identity from `CurrentInvocation`. Never accept
  workspace IDs or authorization filters from a payload. Every SQL read/write remains workspace + Space scoped.
- New account Spaces require both the invocation filter check and `PluginClient.spaces.validate`.
- Credentials use `MailSecrets` / `PluginClient.crypto` only. Never log, return, or place connection records in errors.
  Do not reintroduce a plugin-local encryption key.
- Every IMAP/SMTP entry point must pass through `MailProvider`, which enforces the operator policy before dialing.
  Policy lives at `<dataDir>/mail-policy.json`; an absent file denies all hosts. Do not read legacy environment config.
  `settings.get` / `settings.update` are declared `admin: "superadmin"` in `plugin.json`; preserve both the console
  session check and registry denial for API-key/bridge callers. Updates must remain validated, atomic, and live.
- Preserve SMTP idempotency: reserve the request ID first, never resend a sent/sending/unknown row, and persist
  `unknown` on transport failure. Database commit and SMTP acceptance cannot be atomic; do not add automatic retry.
- Keep mail transport behind `MailProvider` so tests use a fake provider. Do not send real mail in automated tests.
- `src/ui` preserves the legacy forms/layout. Mail data uses `context.call`; no legacy `/api` or `/registry` requests.
  Space names may be read from the console's authenticated `/api/spaces` endpoint.
- Do not migrate legacy data or ciphertext. The plugin schema is intentionally fresh.

## Verification

```sh
pnpm --filter @twodb/plugin-twomail lint && pnpm --filter @twodb/plugin-twomail build && pnpm --filter @twodb/plugin-twomail test
TWOMAIL_TEST_PG=postgres://twodb:twodb@localhost:5432/twodb pnpm --filter @twodb/plugin-twomail exec tsx --test src/server/service.test.ts
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twomail-plugin.test.ts
TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium pnpm --filter @twodb/twodb-console exec tsx --test test/twomail-browser.test.ts
```

The console integration test must stage a unique `it-<hex>` ID. Never provision the real `twomail` role from a test.
