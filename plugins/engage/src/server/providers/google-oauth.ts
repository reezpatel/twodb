import * as oauth from "oauth4webapi";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
}
export interface GoogleTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  email: string;
  scope: string;
}
// Request full provider access now so future write features do not require another consent-screen change.
// Engage currently uses only read API methods; these scopes do not enable writes by themselves.
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://mail.google.com/",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/contacts",
];
const ISSUER = new URL("https://accounts.google.com");
const client = (config: GoogleOAuthConfig): oauth.Client => ({ client_id: config.clientId });
let metadata: Promise<oauth.AuthorizationServer> | undefined;
const authorizationServer = () =>
  (metadata ??= oauth.discoveryRequest(ISSUER, { signal: AbortSignal.timeout(30_000) }).then((response) => oauth.processDiscoveryResponse(ISSUER, response)));

export async function createGoogleAuthorization(config: GoogleOAuthConfig, state: string, verifier: string, nonce: string) {
  const as = await authorizationServer();
  const url = new URL(as.authorization_endpoint!);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", await oauth.calculatePKCECodeChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

export async function exchangeGoogleAuthorization(
  config: GoogleOAuthConfig,
  callbackUrl: string,
  state: string,
  verifier: string,
  nonce: string,
): Promise<GoogleTokens> {
  const as = await authorizationServer();
  const callback = new URL(callbackUrl);
  if (callback.origin + callback.pathname !== config.redirectUrl) throw new Error("OAuth callback does not match the configured redirect URL");
  const parameters = oauth.validateAuthResponse(as, client(config), callback, state);
  const response = await oauth.authorizationCodeGrantRequest(
    as,
    client(config),
    oauth.ClientSecretPost(config.clientSecret),
    parameters,
    config.redirectUrl,
    verifier,
    { signal: AbortSignal.timeout(30_000) },
  );
  const tokens = await oauth.processAuthorizationCodeResponse(as, client(config), response, { expectedNonce: nonce });
  const claims = oauth.getValidatedIdTokenClaims(tokens);
  const email = claims?.email;
  if (typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string" || typeof email !== "string")
    throw new Error("Google did not return offline tokens and a verified email");
  const granted = new Set((tokens.scope ?? "").split(" ").filter(Boolean));
  const scopeAliases: Record<string, string[]> = { email: ["email", "https://www.googleapis.com/auth/userinfo.email"] };
  if (!GOOGLE_SCOPES.every((scope) => (scopeAliases[scope] ?? [scope]).some((candidate) => granted.has(candidate))))
    throw new Error("Google did not grant all Mail, Calendar, and Contacts scopes");
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
    email: email.toLowerCase(),
    scope: tokens.scope ?? "",
  };
}

export async function refreshGoogleTokens(config: GoogleOAuthConfig, tokens: GoogleTokens): Promise<GoogleTokens> {
  if (Date.parse(tokens.expiresAt) - 120_000 > Date.now()) return tokens;
  const as = await authorizationServer();
  const response = await oauth.refreshTokenGrantRequest(as, client(config), oauth.ClientSecretPost(config.clientSecret), tokens.refreshToken, {
    signal: AbortSignal.timeout(30_000),
  });
  const refreshed = await oauth.processRefreshTokenResponse(as, client(config), response);
  if (typeof refreshed.access_token !== "string") throw new Error("Google token refresh failed");
  return {
    ...tokens,
    accessToken: refreshed.access_token,
    refreshToken: typeof refreshed.refresh_token === "string" ? refreshed.refresh_token : tokens.refreshToken,
    expiresAt: new Date(Date.now() + (refreshed.expires_in ?? 3600) * 1000).toISOString(),
  };
}
