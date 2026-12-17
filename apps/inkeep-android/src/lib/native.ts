// Thin wrappers over the app's own Rust commands (see src-tauri/src/lib.rs + native.rs).
import { invoke } from "@tauri-apps/api/core";
import type { CaptureOutcome } from "./native-types";

export interface NativeStatus {
  accessibilityEnabled: boolean;
  android: boolean;
}

export const nativeStatus = () => invoke<NativeStatus>("native_status");
export const openAccessibilitySettings = () => invoke<void>("open_accessibility_settings_cmd");
export const startCapture = () => invoke<void>("start_capture_cmd");
/** Pin a screenshot file to `boardId` (or the default board). Called by the native capture flow. */
export const capturePin = (path: string, boardId?: string | null) => invoke<CaptureOutcome>("capture_pin", { path, boardId: boardId ?? null });

