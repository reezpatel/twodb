import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { normalizeObjectKey } from "./keys.js";

export interface RecordingScope {
  workspaceId: string;
  instanceId: string;
  scopeId: string;
}

/** Opaque, URL-safe identifier; the S3 access key is bound to exactly this scope. */
export function recordingScopeId(workspaceId: string, instanceId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(instanceId)) throw new Error("Invalid recording instance");
  return Buffer.from(JSON.stringify({ workspaceId, instanceId }), "utf8").toString("base64url");
}

export function parseRecordingScope(scopeId: string): RecordingScope {
  if (!/^[A-Za-z0-9_-]{16,512}$/.test(scopeId)) throw new Error("Invalid recording scope");
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(scopeId, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid recording scope");
  }
  if (!value || typeof value !== "object") throw new Error("Invalid recording scope");
  const { workspaceId, instanceId } = value as Record<string, unknown>;
  if (typeof workspaceId !== "string" || !workspaceId || typeof instanceId !== "string") throw new Error("Invalid recording scope");
  if (recordingScopeId(workspaceId, instanceId) !== scopeId) throw new Error("Invalid recording scope");
  return { workspaceId, instanceId, scopeId };
}

export function recordingScopeAccessKey(scopeId: string): string {
  return `AT${createHash("sha256").update(`attendee-s3-access:${scopeId}`).digest("hex").slice(0, 30)}`;
}

/** Deterministic credentials can be re-issued after a Toolkit restart, but survive keyring DEK rotation. */
export function recordingScopeSecret(rootSecret: string, scopeId: string): string {
  return createHmac("sha256", rootSecret).update(`attendee-s3-secret-v1:${scopeId}`).digest("base64url");
}

export function recordingKey(scope: RecordingScope, key: string): string {
  const normalized = normalizeObjectKey(key);
  if (!normalized) throw new Error("Recording key must be a safe relative path");
  if (normalized.length > 900 || normalized.includes("\\") || normalized.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("Recording key must be a safe relative path");
  }
  return `workspace/${scope.workspaceId}/plugin/toolkit/attendee/${scope.instanceId}/${normalized}`;
}

export function safeSecretEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Scope is encoded in the URL and verified by SigV4; the proxy checks its registration before object access. */

/** Empty prefix is valid for ListObjectsV2 but not for object operations. */
export function recordingPrefix(scope: RecordingScope): string {
  return recordingKey(scope, ".keep").slice(0, -".keep".length);
}
