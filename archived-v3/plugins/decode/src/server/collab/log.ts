export interface DecodeRuntimeLog {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export const consoleLog: DecodeRuntimeLog = {
  info: (obj, msg) => console.log(`[decode] ${msg ?? ""}`, obj),
  warn: (obj, msg) => console.warn(`[decode] ${msg ?? ""}`, obj),
  error: (obj, msg) => console.error(`[decode] ${msg ?? ""}`, obj),
};
