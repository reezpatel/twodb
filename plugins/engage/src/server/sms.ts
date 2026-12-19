import { createHash } from "node:crypto";
import { Effect } from "effect";
import { ulid } from "ulid";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { scope } from "./scope.js";
import { engageError } from "./errors.js";
import type { ListSmsInput, Sms, SmsIncoming } from "./domain.js";

interface SmsRow {
  id: string;
  sender: string;
  body: string;
  received_at: Date | string;
  sim: string;
  otp_code: string | null;
  spam: boolean;
}
const out = (row: SmsRow): Sms => ({
  id: row.id,
  sender: row.sender,
  body: row.body,
  receivedAt: new Date(row.received_at).toISOString(),
  sim: row.sim,
  otpCode: row.otp_code,
  spam: row.spam,
});

/** One-time-code detection: a 4-8 digit code (optionally G-123456 style) near a verification keyword. */
export const detectOtp = (body: string): string | null => {
  if (!/\b(otp|code|verification|verify|passcode|password|pin|2fa|one[- ]time)\b/i.test(body)) return null;
  const match = body.match(/(?:^|[^\d])(?:G-)?(\d{3}[- ]?\d{3}|\d{4,8})(?!\d)/);
  return match ? match[1]!.replace(/[- ]/g, "") : null;
};

const hash = (sender: string, body: string, at: string) => createHash("sha256").update(`${sender}\u0000${at}\u0000${body}`).digest("hex");

export const ingestSms = (messages: readonly SmsIncoming[]) =>
  Effect.gen(function* () {
    const current = yield* scope;
    if (!current.userId) return yield* engageError("user_required", "A signed-in user is required");
    const sql = yield* PluginDatabase;
    let imported = 0;
    for (const item of messages) {
      const at = new Date(item.receivedAt);
      if (Number.isNaN(at.getTime())) return yield* engageError("invalid_input", "Invalid Engage input");
      const rows = yield* sql<{ id: string }>`insert into engage_sms
        (id, workspace_id, owner_user_id, sender, body, received_at, sim, otp_code, dedupe_hash)
        values (${`sms_${ulid()}`}, ${current.workspaceId}, ${current.userId}, ${item.sender}, ${item.body}, ${at.toISOString()}, ${item.sim},
          ${detectOtp(item.body)}, ${hash(item.sender, item.body, at.toISOString())})
        on conflict (workspace_id, owner_user_id, dedupe_hash) do nothing returning id`;
      imported += rows.length;
    }
    return { imported, duplicates: messages.length - imported };
  });

export const listSms = (input: ListSmsInput) =>
  Effect.gen(function* () {
    const current = yield* scope;
    const sql = yield* PluginDatabase;
    if (!current.userId) return [];
    const view = input.view === "spam" ? sql`and spam` : input.view === "otp" ? sql`and not spam and otp_code is not null` : sql`and not spam`;
    const like = `%${input.q.replace(/[\\%_]/g, "\\$&")}%`;
    const search = input.q ? sql`and (sender ilike ${like} or body ilike ${like})` : sql``;
    const rows = yield* sql<SmsRow>`select * from engage_sms
      where workspace_id = ${current.workspaceId} and owner_user_id = ${current.userId} ${view} ${search}
      order by received_at desc, id desc limit ${input.limit} offset ${input.offset}`;
    return rows.map(out);
  });

export const markSmsSpam = (smsId: string, spam: boolean) =>
  Effect.gen(function* () {
    const current = yield* scope;
    const sql = yield* PluginDatabase;
    const rows = yield* sql<SmsRow>`update engage_sms set spam = ${spam}
      where id = ${smsId} and workspace_id = ${current.workspaceId} and owner_user_id = ${current.userId} returning *`;
    if (!rows[0]) return yield* engageError("sms_not_found", "Message not found");
    return out(rows[0]);
  });

export const deleteSms = (smsId: string) =>
  Effect.gen(function* () {
    const current = yield* scope;
    const sql = yield* PluginDatabase;
    const rows = yield* sql<{ id: string }>`delete from engage_sms
      where id = ${smsId} and workspace_id = ${current.workspaceId} and owner_user_id = ${current.userId} returning id`;
    if (!rows[0]) return yield* engageError("sms_not_found", "Message not found");
    return { ok: true };
  });
