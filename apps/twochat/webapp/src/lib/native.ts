import { listen } from "@tauri-apps/api/event";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import type { Channel } from "../lib/chat-client";
import type { CallInvite, CallSession } from "../lib/call-contract";

export interface NativeUser {
  id: string;
  name: string;
  email: string;
}
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export function nativeAvailable(): boolean {
  return isTauri && /Android/i.test(navigator.userAgent);
}
export function desktopAvailable(): boolean {
  return isTauri && !nativeAvailable();
}
async function nativeInvoke<T>(command: string, input?: unknown): Promise<T> {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals) throw new Error("Native TwoChat is unavailable");
  return internals.invoke<T>(`plugin:twochat-native|${command}`, input === undefined ? {} : { input });
}
export function restoreNativeSession(): Promise<NativeUser | null> {
  return nativeInvoke<{ authenticated: boolean; user: NativeUser | null }>("restore_session").then((r) => (r.authenticated ? r.user : null));
}
export function loginNative(): Promise<void> {
  return nativeInvoke("login");
}
export function logoutNative(): Promise<void> {
  return nativeInvoke("logout");
}
export function startNativeCall(channel: Channel, video: boolean): Promise<CallSession> {
  return nativeInvoke("start_call", { channelId: channel.id, video, callerName: channel.name });
}
export function answerNativeCall(invite: CallInvite): Promise<CallSession> {
  return nativeInvoke("answer_call", { channelId: invite.channelId, callId: invite.callId, video: invite.video, callerName: invite.callerName });
}
export function endNativeCall(channelId: string): Promise<void> {
  return nativeInvoke("end_call", { channelId, video: false });
}
export function setNativeMuted(enabled: boolean): Promise<void> {
  return nativeInvoke("set_muted", { enabled });
}
export function setNativeCamera(enabled: boolean): Promise<void> {
  return nativeInvoke("set_camera_enabled", { enabled });
}

export async function showNativeNotification(input: { title: string; body: string }): Promise<void> {
  if (!isTauri) return;
  if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return;
  sendNotification({ title: input.title, body: input.body });
}
export async function onNativeCallEvent(callback: (event: string, data: Record<string, unknown>) => void): Promise<() => void> {
  if (!nativeAvailable()) return () => {};
  const listeners = await Promise.all(
    ["callIncoming", "callState"].map((event) => listen<Record<string, unknown>>(event, (message) => callback(event, message.payload))),
  );
  return () => listeners.forEach((off) => off());
}
export function installNativeConsole(gatewayBase: string): void {
  if (!isTauri || !nativeAvailable()) return;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!raw.startsWith("/api/") && !raw.startsWith(gatewayBase)) return original(input, init);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((value, key) => {
      headers[key] = value;
    });
    const body = typeof init?.body === "string" ? init.body : undefined;
    const result = await nativeInvoke<{ status: number; headers: Record<string, string>; body: string }>("http_request", {
      url: raw.startsWith("/") ? `${gatewayBase}/apps/twochat${raw}` : raw,
      method: init?.method ?? (input instanceof Request ? input.method : "GET"),
      headers,
      body,
    });
    return new Response(result.body, { status: result.status, headers: result.headers });
  };
}
