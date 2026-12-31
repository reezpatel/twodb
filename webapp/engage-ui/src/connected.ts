/** The callback selects native mode explicitly; OAuth state remains opaque and server-side. */
export const nativeGoogleCallback = (search: string): boolean => new URLSearchParams(search).get("app") === "1";
/** A native return contains only a valid row id, never OAuth tokens or a TwoDB session. */
export const googleReturn = (account: string): string | undefined => /^[A-Z0-9]{26}$/.test(account) ? `twodb-engage://gmail-connected?account=${encodeURIComponent(account)}` : undefined;

/** The signed-in browser asks the server with this function. Kept injectable for a protocol test without a React import. */
export type FinishGoogle = (method: "engage.account.finish", params: { state: string; code: string }, scope: { workspace: string }) => Promise<{ id: string }>;
export async function finishGoogle(workspaces: string[], state: string, code: string, call: FinishGoogle): Promise<{ id: string }> {
  let last: unknown;
  for (const workspace of workspaces) {
    try { return await call("engage.account.finish", { state, code }, { workspace }); }
    catch (e) {
      last = e;
      if ((e as { code?: string })?.code !== "engage.sign_in_expired") throw e;
    }
  }
  throw last;
}

