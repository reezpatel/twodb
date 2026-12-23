// Diagnostics helper: report boot milestones to logcat through the Rust `diag` command (eprintln →
// Tauri forwards stderr to logcat as RustStdoutStderr). Must never throw or block app startup.
import { invoke } from "@tauri-apps/api/core";

export const diag = (message: string) => {
  try {
    void invoke("diag", { message }).catch(() => undefined);
  } catch {
    /* IPC unavailable during the earliest boot */
  }
};
