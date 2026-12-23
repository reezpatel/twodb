import { invoke } from "@tauri-apps/api/core";

/** Consume a cold native pin link after the JS event listener is ready. */
export function takeNativeLink(prefix: string): Promise<string | null> {
  return invoke<string | null>("take_deep_link", { prefix }).catch(() => null);
}
