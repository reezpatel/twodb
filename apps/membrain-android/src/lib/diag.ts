/// Diagnostics: batched into a single console line so logcat stays readable.
export function diag(message: string) {
  console.log(`[membrain] ${message}`);
}
