import type { Id } from "../api/client.ts";

const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new id, as the server makes them: the time and 80 random bits, in 26 letters. */
export function newId<T extends string>(now = Date.now()): Id<T> {
  let time = "";
  for (let t = now, i = 0; i < 10; i++, t = Math.floor(t / 32)) time = LETTERS[t % 32] + time;
  return time + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => LETTERS[b % 32]).join("");
}
