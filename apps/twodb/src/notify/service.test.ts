import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import type { Kysely } from "kysely";
import { createSqliteDb } from "@twodb/core-data/db";
import { up as notificationsUp } from "../migrations/0008-notifications.js";
import { up as nativePushUp } from "../migrations/0009-native-push.js";
import { registerNativeDevice, unregisterNativeDevice, fcmPayload, type FcmSender } from "./native-push.js";
import { createNotifyService } from "./service.js";
import type { ControlPlaneDb } from "../db/sqlite.js";
import type { TwoDbConfig } from "../config.js";

let db: Kysely<ControlPlaneDb>;
const file = path.join(tmpdir(), `notify-test-${process.pid}.sqlite`);

const config = { VAPID_SUBJECT: "mailto:test@example.com" } as TwoDbConfig; // no VAPID keys → push disabled
const appBaseUrl = (slug: string) => `https://${slug}.twodb.io`;

before(async () => {
  db = createSqliteDb<ControlPlaneDb>({ file });
  await notificationsUp(db as unknown as Kysely<unknown>);
  await nativePushUp(db as unknown as Kysely<unknown>);
});

after(async () => {
  await db.destroy();
  for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
});

test("send stores a notification and resolves an app-relative deep link", async () => {
  const notify = createNotifyService(db, config, { appBaseUrl });
  const { notification, pushed } = await notify.send("twochat", {
    userId: "usr_1",
    kind: "mention",
    title: "Ada mentioned you",
    body: "hello @you",
    deepLink: "/chat?channel=ch_1&message=m_1",
  });
  assert.equal(pushed, 0); // push not configured without VAPID keys
  assert.equal(notification.app, "twochat");
  assert.equal(notification.deepLink, "https://twochat.twodb.io/chat?channel=ch_1&message=m_1");
  assert.equal(notification.readAt, null);

  const row = await db.selectFrom("notification").selectAll().where("id", "=", notification.id).executeTakeFirst();
  assert.equal(row?.user_id, "usr_1");
  assert.equal(row?.kind, "mention");
});

test("send keeps absolute deep links untouched", async () => {
  const notify = createNotifyService(db, config, { appBaseUrl });
  const { notification } = await notify.send("twochat", {
    userId: "usr_1",
    kind: "dm",
    title: "DM",
    body: "",
    deepLink: "https://chat.example.com/x",
  });
  assert.equal(notification.deepLink, "https://chat.example.com/x");
});

test("send validates input", async () => {
  const notify = createNotifyService(db, config, { appBaseUrl });
  await assert.rejects(() => notify.send("twochat", { userId: "usr_1", kind: "", title: "", body: "" }));
});

test("push is skipped when VAPID is not configured", async () => {
  const notify = createNotifyService(db, config, { appBaseUrl });
  assert.equal(notify.pushConfigured(), false);
  assert.equal(notify.vapidPublicKey(), null);
});

test("native FCM devices are user-scoped and receive incoming-call metadata", async () => {
  const token = "native-token-1234567890";
  await registerNativeDevice(db, "usr_1", "twochat", { token, platform: "android", deviceLabel: "Pixel" });
  await assert.rejects(() => registerNativeDevice(db, "usr_2", "twochat", { token, platform: "android" }));
  const calls: import("./native-push.js").FcmMessage[] = [];
  const sender: FcmSender = {
    send: async (message) => {
      calls.push(message);
    },
  };
  const notify = createNotifyService(db, config, { appBaseUrl, fcmSender: sender });
  const result = await notify.send("twochat", {
    userId: "usr_1",
    kind: "incoming-call",
    title: "Alice",
    body: "Incoming call",
    data: { type: "incoming_call", callId: "call_1", channelId: "dm_1", video: true },
  });
  assert.equal(result.pushed, 1);
  assert.equal(calls[0].incomingCall, true);
  assert.equal(calls[0].callId, "call_1");
  assert.equal(calls[0].data.video, "true");
  assert.equal(calls[0].data.token, undefined);
  await unregisterNativeDevice(db, "usr_2", token);
  assert.equal(
    await db
      .selectFrom("native_push_registration")
      .selectAll()
      .execute()
      .then((r) => r.length),
    1,
  );
  await unregisterNativeDevice(db, "usr_1", token);
  assert.equal(
    await db
      .selectFrom("native_push_registration")
      .selectAll()
      .execute()
      .then((r) => r.length),
    0,
  );
});

test("permanently invalid FCM token is pruned; ordinary messages use normal priority", async () => {
  const token = "expired-token-1234567890";
  await registerNativeDevice(db, "usr_1", "twochat", { token, platform: "android" });
  let captured: import("./native-push.js").FcmMessage | undefined;
  const sender: FcmSender = {
    send: async (message) => {
      captured = message;
      throw Object.assign(new Error("invalid"), { code: "messaging/registration-token-not-registered" });
    },
  };
  const notify = createNotifyService(db, config, { appBaseUrl, fcmSender: sender });
  const result = await notify.send("twochat", { userId: "usr_1", kind: "dm", title: "Alice", body: "hello", data: { channelId: "dm_1" } });
  assert.equal(result.pushed, 0);
  assert.equal(captured?.incomingCall, false);
  assert.equal(
    await db
      .selectFrom("native_push_registration")
      .selectAll()
      .execute()
      .then((r) => r.length),
    0,
  );
});

test("FCM payload stringifies structured fields without leaking credentials", () => {
  const message = fcmPayload(
    { id: "n1", app: "twochat", kind: "incoming-call", title: "Alice", body: "", deepLink: null, readAt: null, createdAt: new Date().toISOString() },
    { type: "incoming_call", callId: "c1", video: false },
  );
  assert.equal(message.incomingCall, true);
  assert.equal(message.data.video, "false");
  assert.equal(message.data.deepLink, "");
  assert.equal(message.data.apiSecret, undefined);
});
