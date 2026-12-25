import type { Id } from "@twodb/app-kit/lib";

const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The same id as `Id::derived` of the server: the same name and key always give the same one. */
export async function derivedId<T extends string>(name: string, key: string): Promise<Id<T>> {
  const text = new TextEncoder();
  const [n, k] = [text.encode(name), text.encode(key)];
  const all = new Uint8Array(8 + n.length + k.length);
  new DataView(all.buffer).setBigUint64(0, BigInt(n.length));
  all.set(n, 8);
  all.set(k, 8 + n.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  let number = 0n;
  for (const b of hash.slice(0, 10)) number = (number << 8n) | BigInt(b);
  let out = "";
  for (let i = 0; i < 26; i++, number >>= 5n) out = LETTERS[Number(number & 31n)] + out;
  return out;
}
export const preferenceId = (user: string) => derivedId<"PreferenceRow">("cord.preference", user);
