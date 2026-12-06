import type { Kysely } from "kysely";
import { ulid } from "ulid";
import type { ControlPlaneDb } from "../db/sqlite.js";
import type { Notification } from "@twodb/core-notify";

export interface FcmMessage {
  token: string;
  data: Record<string, string>;
  callId?: string;
  incomingCall: boolean;
}
export interface FcmSender {
  send(input: FcmMessage): Promise<void>;
}

export function createFcmSender(config: { FIREBASE_SERVICE_ACCOUNT_JSON?: string; FIREBASE_SERVICE_ACCOUNT_FILE?: string }): FcmSender | null {
  let appPromise: Promise<import("firebase-admin/messaging").Messaging> | null = null;
  if (!config.FIREBASE_SERVICE_ACCOUNT_JSON && !config.FIREBASE_SERVICE_ACCOUNT_FILE) return null;
  const messaging = async () => {
    if (!appPromise)
      appPromise = (async () => {
        const admin = await import("firebase-admin/app");
        const { readFile } = await import("node:fs/promises");
        const raw = config.FIREBASE_SERVICE_ACCOUNT_JSON ?? (await readFile(config.FIREBASE_SERVICE_ACCOUNT_FILE!, "utf8"));
        const credential = admin.cert(JSON.parse(raw) as import("firebase-admin/app").ServiceAccount);
        const existing = admin.getApps().find((app) => app.name === "twochat-push");
        const app = existing ?? admin.initializeApp({ credential }, "twochat-push");
        return (await import("firebase-admin/messaging")).getMessaging(app);
      })();
    return appPromise;
  };
  return {
    async send(input) {
      const messagingApi = await messaging();
      await messagingApi.send({
        token: input.token,
        data: input.data,
        android: {
          priority: input.incomingCall ? "high" : "normal",
          ttl: input.incomingCall ? 45_000 : 60 * 60 * 1000,
          collapseKey: input.callId,
        },
      });
    },
  };
}

export function fcmPayload(n: Notification, data?: Record<string, unknown>): { data: Record<string, string>; incomingCall: boolean; callId?: string } {
  const payload = { ...data, title: n.title, body: n.body, deepLink: n.deepLink ?? "", notificationId: n.id, app: n.app, kind: n.kind };
  const dataValues = Object.fromEntries(
    Object.entries(payload)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]),
  );
  const incomingCall = data?.type === "incoming_call" && typeof data.callId === "string";
  return { data: dataValues, incomingCall, ...(incomingCall ? { callId: data!.callId as string } : {}) };
}

export async function registerNativeDevice(
  db: Kysely<ControlPlaneDb>,
  userId: string,
  app: string,
  input: { token: string; platform: "android"; deviceLabel?: string },
) {
  const now = new Date().toISOString();
  // Reject ownership transfer: another user must not inherit this device.
  const existing = await db.selectFrom("native_push_registration").select("user_id").where("token", "=", input.token).executeTakeFirst();
  if (existing && existing.user_id !== userId) throw new Error("device_registered_to_another_user");
  await db
    .insertInto("native_push_registration")
    .values({
      id: `dev_${ulid()}`,
      user_id: userId,
      app,
      platform: input.platform,
      token: input.token,
      device_label: input.deviceLabel ?? null,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.column("token").doUpdateSet({ user_id: userId, app, platform: input.platform, device_label: input.deviceLabel ?? null, updated_at: now }),
    )
    .execute();
  return { ok: true };
}

export async function unregisterNativeDevice(db: Kysely<ControlPlaneDb>, userId: string, token: string): Promise<void> {
  await db.deleteFrom("native_push_registration").where("token", "=", token).where("user_id", "=", userId).execute();
}

export async function fanOutFcm(
  db: Kysely<ControlPlaneDb>,
  sender: FcmSender | null,
  userId: string,
  n: Notification,
  data?: Record<string, unknown>,
): Promise<number> {
  if (!sender) return 0;
  const devices = await db.selectFrom("native_push_registration").selectAll().where("user_id", "=", userId).where("app", "=", n.app).execute();
  const message = fcmPayload(n, data);
  const delivered = await Promise.all(
    devices.map(async (device) => {
      try {
        await sender.send({ token: device.token, ...message });
        return true;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
          await db.deleteFrom("native_push_registration").where("id", "=", device.id).execute();
        }
        return false;
      }
    }),
  );
  return delivered.filter(Boolean).length;
}
