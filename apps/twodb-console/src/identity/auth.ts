import { Effect } from "effect";
import { betterAuth } from "better-auth";
import { passkey } from "@better-auth/passkey";
import { bearer } from "better-auth/plugins";
import type { ConsoleConfig } from "../config.js";
import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";
import { getMigrations } from "better-auth/db/migration";
import { APIError } from "better-auth/api";

/** Console-only identity. Plugins never see this engine or its secret. */
export function createConsoleAuth(db: ConsoleDatabase, config: ConsoleConfig) {
  const pendingFirstRegistrations = new Map<string, { email: string; workspaceId: string }>();
  return betterAuth({
    database: { db: db as any, type: "sqlite" },
    secret: config.authSecret,
    baseURL: config.consoleUrl,
    trustedOrigins: [config.consoleUrl],
    emailAndPassword: { enabled: false },
    plugins: [
      passkey({
        rpName: "TwoDB Console",
        rpID: config.passkeyRpId,
        origin: config.consoleUrl,
        registration: {
          requireSession: false,
          resolveUser: async ({ context }) => {
            const email = String(context ?? "").trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new APIError("BAD_REQUEST", { message: "A valid email is required" });
            const count = await db.selectFrom("console_user").select("id").execute();
            if (count.length) throw new APIError("FORBIDDEN", { message: "Bootstrap registration is closed" });
            const id = randomId();
            pendingFirstRegistrations.set(id, { email, workspaceId: randomId() });
            // Reserve a candidate only. A cancelled/failed WebAuthn ceremony must
            // not create the superadmin or permanently close first-user setup.
            return { id, name: email, displayName: email };
          },
          afterVerification: async ({ user, ctx }) => {
            const pending = pendingFirstRegistrations.get(user.id);
            if (!pending) throw new Error("Unknown or expired first-user registration");
            const timestamp = new Date();
            await ctx.context.internalAdapter.createUser(
              {
                id: user.id,
                email: pending.email,
                name: pending.email,
                emailVerified: true,
                createdAt: timestamp,
                updatedAt: timestamp,
              },
              { method: "passkey-first-user" },
            );
            await db.transaction().execute(async (trx) => {
              const count = await trx.selectFrom("console_user").select("id").execute();
              if (count.length) throw new APIError("FORBIDDEN", { message: "Bootstrap registration is closed" });
              const timestamp = new Date().toISOString();
              await trx.insertInto("console_user").values({ id: user.id, name: pending.email, is_superadmin: 1, created_at: timestamp }).execute();
              await trx.insertInto("workspace").values({ id: pending.workspaceId, name: "Default", created_at: timestamp }).execute();
              await trx.insertInto("space").values({ id: randomId(), workspace_id: pending.workspaceId, name: "default", created_at: timestamp }).execute();
              await trx
                .insertInto("workspace_member")
                .values({ workspace_id: pending.workspaceId, user_id: user.id, role: "owner", created_at: timestamp })
                .execute();
            });
            pendingFirstRegistrations.delete(user.id);
          },
        },
      }),
      bearer(),
    ],
  });
}

export async function requireUser(auth: ReturnType<typeof createConsoleAuth>, db: ConsoleDatabase, headers: Headers) {
  const session = await auth.api.getSession({ headers });
  if (!session?.user) return null;
  const user = await db.selectFrom("console_user").selectAll().where("id", "=", session.user.id).executeTakeFirst();
  if (!user) return null;
  const memberships = await db.selectFrom("workspace_member").selectAll().where("user_id", "=", user.id).execute();
  return { user, memberships };
}

export async function migrateConsoleAuth(db: ConsoleDatabase, config: ConsoleConfig) {
  const { runMigrations } = await getMigrations(createConsoleAuth(db, config).options);
  await runMigrations();
}
