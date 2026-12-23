import { Effect } from "effect";
import * as oauth from "oauth4webapi";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { EngageConfig } from "./config.js";
import { EngageSecrets } from "./secrets.js";
import { engageError } from "./errors.js";
import { scope, requireSpace } from "./scope.js";
import * as repo from "./repository.js";
import { createGoogleAuthorization, exchangeGoogleAuthorization, refreshGoogleTokens, type GoogleTokens } from "./providers/google-oauth.js";
import { fetchGmailInbox, fetchGoogleEvents } from "./providers/google.js";
import { visibleAccount, withSyncLock } from "./services.js";

interface PendingFlow {
  userId: string;
  workspaceId: string;
  spaceId: string;
  name: string;
  verifier: string;
  nonce: string;
  expiresAt: number;
}
const flows = new Map<string, PendingFlow>();
const prune = () => {
  const now = Date.now();
  for (const [key, flow] of flows) if (flow.expiresAt <= now) flows.delete(key);
};

export const startGoogle = (spaceId: string, name: string) =>
  Effect.gen(function* () {
    prune();
    const current = yield* scope;
    yield* requireSpace(spaceId);
    const config = yield* (yield* EngageConfig).google();
    const state = oauth.generateRandomState();
    const verifier = oauth.generateRandomCodeVerifier();
    const nonce = oauth.generateRandomNonce();
    const url = yield* Effect.tryPromise({
      try: () => createGoogleAuthorization(config, state, verifier, nonce),
      catch: () => engageError("oauth_start_failed", "Unable to start Google sign-in", true),
    });
    flows.set(state, { userId: current.userId, workspaceId: current.workspaceId, spaceId, name, verifier, nonce, expiresAt: Date.now() + 10 * 60_000 });
    return { url, state };
  });

export const completeGoogle = (state: string, callbackUrl: string) =>
  Effect.gen(function* () {
    prune();
    const current = yield* scope;
    const flow = flows.get(state);
    if (!flow) return yield* engageError("oauth_expired", "Google sign-in expired. Start again.");
    if (flow.userId !== current.userId || flow.workspaceId !== current.workspaceId || (!current.allSpaces && !current.spaceIds.includes(flow.spaceId)))
      return yield* engageError("oauth_state_mismatch", "Google sign-in does not belong to this user and Space");
    yield* requireSpace(flow.spaceId);
    const config = yield* (yield* EngageConfig).google();
    const tokens = yield* Effect.tryPromise({
      try: () => exchangeGoogleAuthorization(config, callbackUrl, state, flow.verifier, flow.nonce),
      catch: (cause) => {
        const detail = cause instanceof Error ? cause.message : "";
        const providerError =
          typeof cause === "object" && cause && "error" in cause && typeof cause.error === "string" && /^[a-z_]+$/.test(cause.error) ? ` (${cause.error})` : "";
        const reason = /redirect|state/i.test(detail)
          ? "callback or redirect URL mismatch"
          : /scope/i.test(detail)
            ? "required Google scopes were not granted"
            : /nonce|ID Token|issuer|audience|JWT|claim/i.test(detail)
              ? "Google identity validation failed"
              : /refresh token|offline tokens/i.test(detail)
                ? "Google did not return offline access; reconnect with consent"
                : "Google token endpoint rejected the exchange or was unavailable";
        return engageError("oauth_exchange_failed", `Google sign-in could not be completed: ${reason}${providerError}`);
      },
    });
    flows.delete(state);
    const id = `acc_${crypto.randomUUID()}`;
    const secretCiphertext = yield* (yield* EngageSecrets).seal(tokens, `engage-account-v1:${id}`);
    return yield* repo.createAccount(yield* PluginDatabase, current, {
      id,
      spaceId: flow.spaceId,
      provider: "gmail",
      name: flow.name,
      address: tokens.email,
      secretCiphertext,
    });
  });

const liveTokens = (accountId: string, ciphertext: string) =>
  Effect.gen(function* () {
    const config = yield* (yield* EngageConfig).google();
    const opened = yield* (yield* EngageSecrets).open<GoogleTokens>(ciphertext, `engage-account-v1:${accountId}`);
    const tokens = yield* Effect.tryPromise({
      try: () => refreshGoogleTokens(config, opened.value),
      catch: () => engageError("reauthorization_required", "Google authorization expired. Reconnect the account."),
    });
    if (tokens !== opened.value || !opened.current) {
      const account = yield* visibleAccount(accountId);
      const sealed = yield* (yield* EngageSecrets).seal(tokens, `engage-account-v1:${accountId}`);
      yield* repo.resealAccount(yield* PluginDatabase, account, sealed);
    }
    return tokens;
  });

export const syncGmail = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* visibleAccount(accountId);
    if (account.provider !== "gmail") return yield* engageError("invalid_provider", "This account does not use Gmail");
    const sql = yield* PluginDatabase;
    return yield* withSyncLock(
      `${accountId}:mail`,
      Effect.gen(function* () {
        yield* repo.syncStart(sql, accountId, "mail");
        const result = yield* Effect.gen(function* () {
          const tokens = yield* liveTokens(accountId, account.secret_ciphertext);
          const incoming = yield* Effect.tryPromise({
            try: () => fetchGmailInbox(tokens.accessToken),
            catch: () => engageError("mail_sync_failed", "Gmail sync failed", true),
          });
          return yield* repo.importMessages(sql, account, incoming);
        }).pipe(
          Effect.tapError((error) =>
            Effect.gen(function* () {
              yield* repo.syncFailure(sql, accountId, "mail", "Gmail sync failed");
              if (error instanceof Error && "code" in error && error.code === "reauthorization_required")
                yield* repo.setAccountStatus(sql, accountId, "reauthorization_required");
            }),
          ),
        );
        yield* repo.syncSuccess(sql, accountId, "mail");
        return { ...result, syncedAt: new Date().toISOString() };
      }),
    );
  });

export const syncCalendar = (accountId: string, from: string, to: string) =>
  Effect.gen(function* () {
    const account = yield* visibleAccount(accountId);
    if (account.provider !== "gmail") return yield* engageError("calendar_unavailable", "Calendar sync is available for Gmail accounts");
    if (!(to > from && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000))
      return yield* engageError("invalid_range", "Range must be positive and at most 366 days");
    const sql = yield* PluginDatabase;
    return yield* withSyncLock(
      `${accountId}:calendar`,
      Effect.gen(function* () {
        yield* repo.syncStart(sql, accountId, "calendar");
        const result = yield* Effect.gen(function* () {
          const tokens = yield* liveTokens(accountId, account.secret_ciphertext);
          const incoming = yield* Effect.tryPromise({
            try: () => fetchGoogleEvents(tokens.accessToken, from, to),
            catch: () => engageError("calendar_sync_failed", "Calendar sync failed", true),
          });
          return yield* repo.importEvents(sql, accountId, incoming, from, to);
        }).pipe(
          Effect.tapError((error) =>
            Effect.gen(function* () {
              yield* repo.syncFailure(sql, accountId, "calendar", "Calendar sync failed");
              if (error instanceof Error && "code" in error && error.code === "reauthorization_required")
                yield* repo.setAccountStatus(sql, accountId, "reauthorization_required");
            }),
          ),
        );
        yield* repo.syncSuccess(sql, accountId, "calendar");
        return { ...result, syncedAt: new Date().toISOString() };
      }),
    );
  });
