import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

/**
 * Console secure store, envelope-encrypted:
 *   KEK  = HKDF(TWODB_KEYRING_SECRET ?? AUTH_SECRET)           — never stored
 *   DEK  = random 32 bytes per key version, wrapped by the KEK — rows in `keyring_key`
 *   data = AES-256-GCM(DEK, aad = "<scope>"), tagged with the DEK version
 * Rotation adds a new active DEK; old versions stay readable (retired) until `rewrap` migrates every row, so a
 * rotation never needs downtime and plugins never see a key. Rotating the KEK secret itself is `rewrapKeys(oldSecret)`.
 */
const PREFIX = "k1:";
const hkdf = (secret: string, purpose: string) => Buffer.from(hkdfSync("sha256", secret, "twodb-console", purpose, 32));

function seal(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}
function open(key: Buffer, encoded: string, aad: string): string {
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.length < 28) throw new Error("invalid ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export class Keyring {
  private readonly deks = new Map<number, Buffer>();
  private kek: Buffer;
  private activeVersion = 0;
  constructor(
    private readonly db: ConsoleDatabase,
    secret: string,
  ) {
    this.kek = hkdf(secret, "keyring-kek-v1");
  }

  /** Creates the first DEK on a fresh console and loads all keys. Safe to call concurrently across restarts. */
  async init(): Promise<void> {
    let rows = await this.db.selectFrom("keyring_key").selectAll().execute();
    if (!rows.length) {
      await this.db
        .insertInto("keyring_key")
        .values(this.newKeyRow(1))
        .onConflict((oc) => oc.doNothing())
        .execute();
      rows = await this.db.selectFrom("keyring_key").selectAll().execute();
    }
    this.deks.clear();
    for (const row of rows) this.deks.set(row.version, Buffer.from(open(this.kek, row.wrapped_key, `dek:${row.version}`), "base64url"));
    this.activeVersion = Math.max(...rows.filter((row) => row.status === "active").map((row) => row.version), 0);
    if (!this.activeVersion) throw new Error("keyring has no active key");
  }

  private newKeyRow(version: number) {
    const dek = randomBytes(32);
    return {
      id: randomId(),
      version,
      wrapped_key: seal(this.kek, dek.toString("base64url"), `dek:${version}`),
      status: "active" as const,
      created_at: new Date().toISOString(),
      retired_at: null,
    };
  }

  get currentVersion() {
    return this.activeVersion;
  }

  /** Encrypt `plaintext` bound to `scope` (e.g. `secret:<plugin>:<workspace>:<name>`). */
  encrypt(plaintext: string, scope: string): { ciphertext: string; keyVersion: number } {
    const key = this.deks.get(this.activeVersion)!;
    return { ciphertext: `${PREFIX}${this.activeVersion}:${seal(key, plaintext, scope)}`, keyVersion: this.activeVersion };
  }

  decrypt(ciphertext: string, scope: string): { plaintext: string; keyVersion: number; current: boolean } {
    if (!ciphertext.startsWith(PREFIX)) throw new Error("unsupported ciphertext");
    const [version, body] = ciphertext.slice(PREFIX.length).split(/:(.*)/s, 2) as [string, string];
    const key = this.deks.get(Number(version));
    if (!key) throw new Error("unknown key version");
    return { plaintext: open(key, body, scope), keyVersion: Number(version), current: Number(version) === this.activeVersion };
  }

  /** Adds a new active DEK. Existing data stays readable; call `rewrapAll` (or let reads lazily upgrade) to migrate it. */
  async rotate(): Promise<number> {
    const version = this.activeVersion + 1;
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable("keyring_key").set({ status: "retired", retired_at: new Date().toISOString() }).where("status", "=", "active").execute();
      await trx.insertInto("keyring_key").values(this.newKeyRow(version)).execute();
    });
    await this.init();
    return version;
  }

  /** Re-encrypts every stored secret under the active key. Returns the number of rows migrated. */
  async rewrapAll(): Promise<number> {
    let migrated = 0;
    for (const row of await this.db.selectFrom("plugin_secret").selectAll().where("key_version", "!=", this.activeVersion).execute()) {
      const scope = secretScope(row.plugin_id, row.workspace_id, row.name);
      const next = this.encrypt(this.decrypt(row.ciphertext, scope).plaintext, scope);
      const result = await this.db
        .updateTable("plugin_secret")
        .set({ ciphertext: next.ciphertext, key_version: next.keyVersion })
        .where("plugin_id", "=", row.plugin_id)
        .where("workspace_id", "=", row.workspace_id)
        .where("name", "=", row.name)
        .where("revision", "=", row.revision)
        .executeTakeFirst();
      if (Number(result.numUpdatedRows)) migrated++;
    }
    return migrated;
  }

  /** Master-secret rotation: re-wrap every DEK from the previous KEK secret to the current one. */
  static async rewrapKeys(db: ConsoleDatabase, oldSecret: string, newSecret: string): Promise<void> {
    const from = hkdf(oldSecret, "keyring-kek-v1");
    const to = hkdf(newSecret, "keyring-kek-v1");
    await db.transaction().execute(async (trx) => {
      for (const row of await trx.selectFrom("keyring_key").selectAll().execute()) {
        const dek = open(from, row.wrapped_key, `dek:${row.version}`);
        await trx
          .updateTable("keyring_key")
          .set({ wrapped_key: seal(to, dek, `dek:${row.version}`) })
          .where("id", "=", row.id)
          .execute();
      }
    });
  }
}

export const secretScope = (pluginId: string, workspaceId: string, name: string) => `secret:${pluginId}:${workspaceId}:${name}`;
