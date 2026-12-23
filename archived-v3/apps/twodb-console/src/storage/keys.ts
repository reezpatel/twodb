import { HostError } from "@twodb/plugin-protocol";

export function normalizeObjectKey(input: string): string {
  if (!input.trim() || input.trim().startsWith("/") || input.trim().startsWith("\\"))
    throw new HostError({ code: "invalid_object_key", message: "Object key must be a safe relative path", retryable: false });
  const key = input.trim().replace(/\\/g, "/");
  if (!key || key.length > 1024 || key.includes("\0") || key.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new HostError({ code: "invalid_object_key", message: "Object key must be a safe relative path", retryable: false });
  }
  return key;
}

export function storagePrefix(workspaceId: string, pluginId: string): string {
  return `workspace/${workspaceId}/plugin/${pluginId}/`;
}
