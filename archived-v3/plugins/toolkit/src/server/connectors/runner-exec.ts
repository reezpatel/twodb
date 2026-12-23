/**
 * Run shell commands on a Dispatch runner, shared by every connector that manages something on a runner host.
 * Toolkit never reaches a runner directly (runners only dial out to Dispatch): every call goes through Dispatch `exec.run`.
 */
import type { ConnectorHost } from "./types.js";

/** An error with an HTTP-ish status, so the console can map it (409 runner offline, 502 upstream failure, ...). */
export class RunnerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface RunnerExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Run a shell command on a Dispatch runner. Secrets travel in `env`, never in the command text. */
export async function runnerExec(
  host: ConnectorHost | undefined,
  runner: string,
  command: string,
  env: Record<string, string> = {},
  timeoutMs = 60_000,
  ErrorClass: new (message: string, status: number) => Error = RunnerError,
): Promise<RunnerExecResult> {
  if (!host) throw new ErrorClass("platform not connected", 503);
  try {
    const res = (await host.bridge(
      "dispatch",
      "exec.run",
      { runnerId: runner, command, env, timeoutMs: Math.min(timeoutMs, 25_000) },
      { timeoutMs: timeoutMs + 15_000 },
    )) as { exitCode?: unknown; stdout?: unknown; stderr?: unknown };
    return { exitCode: Number(res?.exitCode ?? -1), stdout: String(res?.stdout ?? ""), stderr: String(res?.stderr ?? "") };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "runner_offline") throw new ErrorClass(`runner "${runner}" is offline`, 409);
    if (err instanceof ErrorClass) throw err;
    throw new ErrorClass(`dispatch exec failed: ${(err as Error)?.message ?? String(err)}`, 502);
  }
}
