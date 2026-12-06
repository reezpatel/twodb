import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/** Latest console host context, bound by main.tsx so non-React modules (the API client, sockets) can call the backend. */
let current: ConsolePluginContext | null = null;

export function bindHost(context: ConsolePluginContext): void {
  current = context;
}

export function getHost(): ConsolePluginContext {
  if (!current) throw new Error("decode host context is not bound");
  return current;
}

export function callHost<T>(method: string, payload?: unknown): Promise<T> {
  return getHost().call<T>(method, payload ?? {});
}
