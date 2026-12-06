import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { Schema } from "effect";
import { PluginInvocation } from "./domain.js";

export function canonicalInvocation(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalInvocation);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonicalInvocation(child)]),
    );
  }
  return value;
}

export function invocationSigningKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "twodb-console", "plugin-invocation-v1", 32));
}

export function signInvocationBody(body: unknown, key: Uint8Array): string {
  return createHmac("sha256", key)
    .update(JSON.stringify(canonicalInvocation(body)))
    .digest("base64url");
}

/** Verify a host-issued invocation using the derived key from the private bootstrap. */
export function verifyPluginInvocation(value: unknown, encodedKey: string, pluginId: string): PluginInvocation {
  const decoded = Schema.decodeUnknownSync(PluginInvocation)(value);
  const { proof, ...body } = decoded;
  const expected = signInvocationBody(body, Buffer.from(encodedKey, "base64url"));
  const actual = Buffer.from(proof);
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) throw new Error("invalid invocation proof");
  if (decoded.targetPluginId !== pluginId) throw new Error("invocation target is invalid");
  if (decoded.caller.kind !== "host") throw new Error("browser transport requires a host invocation");
  if (Date.parse(decoded.deadline) <= Date.now()) throw new Error("invocation deadline is invalid");
  return decoded;
}
