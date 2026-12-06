# TwoMail plugin

TwoMail is the Effect plugin port of `apps/twomail` (kept for reference). It provides the original plain-text
IMAP inbox / SMTP compose UI as a console microfrontend. No legacy accounts, messages, or encryption keys are
migrated: a new installation starts with an empty plugin-owned PostgreSQL schema.

## Behavior

- Five mail RPCs: `accounts.list`, `accounts.create`, `accounts.sync`, `messages.list`, `messages.send`.
- Two superadmin-only settings RPCs: `settings.get`, `settings.update`.
- Workspace and Space visibility comes only from the host-signed invocation.
- IMAP uses implicit TLS; SMTP uses implicit TLS or required STARTTLS.
- ImapFlow imports at most the latest 100 INBOX messages, skipping messages over 2 MB. UIDVALIDITY + UID deduplicate
  imports. Mailparser produces plain text only (truncated to 100,000 characters); HTML is not rendered.
- The complete connection record is encrypted by the console keyring (`PluginClient.crypto`), not a plugin-local key.
  Ciphertext and connection details are never returned by an RPC. Rotated console keys are lazily re-encrypted.
- Nodemailer sends one plain-text recipient. A UUID `requestId` reserves a submission before SMTP is called. Repeating
  an identical sent request returns its stored row without resending. Changed content is rejected. `sending` and
  `unknown` are never automatically retried. SMTP acceptance does not prove recipient delivery.

## Operator network policy

Open **TwoMail → Settings** as a console superadmin. Enter exact IMAP/SMTP hostnames separated by newlines or commas,
then choose **Save settings**. The RPC normalizes, deduplicates, and atomically persists the list to the plugin's
private `mail-policy.json`; changes apply immediately without a restart. Saving an empty list disables all new mail
connections. Non-superadmin sessions, API keys, and plugin bridge callers cannot read or change this policy.

For disaster recovery, the same policy can be edited directly on the console host:

```text
<console work dir>/plugins/twomail/data/mail-policy.json
```

For the standard local v3 stack, that is `.twodb-console-v3/plugins/twomail/data/mail-policy.json`:

```json
{
  "allowedHosts": ["imap.example.com", "smtp.example.com"]
}
```

Hostnames are exact and case-insensitive. Missing file, an empty list, or an unlisted IMAP/SMTP host denies the
connection before any network operation. Restart/reinstall after editing the file directly (not required when using Settings). Approve only trusted
DNS destinations: this policy is the guard against tenant-selected connections to internal services.

**Shared-space warning:** anyone who can access a Space can read its mail and send from its accounts. Use a private
Space for personal accounts.

## Develop and verify

```sh
pnpm --filter @twodb/plugin-twomail lint
pnpm --filter @twodb/plugin-twomail build
pnpm --filter @twodb/plugin-twomail test

# Real PostgreSQL service suite with fake IMAP/SMTP; no real recipients:
TWOMAIL_TEST_PG=postgres://twodb:twodb@localhost:5432/twodb \
  pnpm --filter @twodb/plugin-twomail exec tsx --test src/server/service.test.ts

# Isolated real console worker (requires the plugin build first):
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twomail-plugin.test.ts

# Real Chromium mount/form smoke test (no real mail connection):
TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium \
  pnpm --filter @twodb/twodb-console exec tsx --test test/twomail-browser.test.ts
```

The integration test stages a unique `it-<hex>` plugin ID. Never install the real `twomail` ID from a test:
provisioning rotates that plugin role's password and can take down a live installation. Actual IMAP/SMTP
interoperability and browser interaction still require an operator-approved test account.

The original feature limits remain: manual sync only, no folders/labels/threading/replies/attachments/durable drafts,
no account editing/disconnect, and no background outbox recovery.
