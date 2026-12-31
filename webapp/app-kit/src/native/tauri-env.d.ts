/** Supplied by the Tauri CLI when the native frontend is built. */
interface ImportMetaEnv {
  readonly TAURI_ENV_PLATFORM?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
