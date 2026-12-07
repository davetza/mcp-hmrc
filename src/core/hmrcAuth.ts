/**
 * HMRC OAuth 2.0 (authorization-code) — environment-aware.
 *
 * The user authenticates with their Government Gateway credentials at HMRC's
 * authorize endpoint; we exchange the returned code for an access token (~4h)
 * and a single-use rotating refresh token (absolute 18-month lifetime). Every
 * refresh returns a NEW refresh token, so the whole tuple must be persisted
 * atomically (see tokenStore + the in-isolate mutex in client.ts).
 */

import type { HmrcConfig } from "./config.js";
import { hmrcUrls } from "./config.js";
import type { StoredTokens } from "./tokenStore.js";

interface TokenEndpointResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
}

export class RefreshTokenRejectedError extends Error {
  readonly name = "RefreshTokenRejectedError" as const;
}

/**
 * Build the HMRC authorize URL the user is redirected to. Caller generates and
 * signs/stores the `state` (CSRF guard). Scopes are space-delimited per OAuth.
 */
export function buildAuthorizeURL(config: HmrcConfig, state: string): string {
  const url = new URL(hmrcUrls(config.environment).authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

function tokenResponseToStored(data: TokenEndpointResponse): StoredTokens {
  // HMRC access tokens last ~4h; fall back defensively if expires_in is absent.
  const lifetimeSeconds = data.expires_in ?? 4 * 3600;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + lifetimeSeconds * 1000),
  };
}

export async function exchangeCodeForTokens(
  config: HmrcConfig,
  code: string,
): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
  });

  const response = await fetch(hmrcUrls(config.environment).tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token exchange failed (${response.status}): ${text.slice(0, 300)}`);
  }

  return tokenResponseToStored((await response.json()) as TokenEndpointResponse);
}

export async function refreshAccessToken(
  config: HmrcConfig,
  refreshToken: string,
): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  const response = await fetch(hmrcUrls(config.environment).tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    // invalid_grant (single-use refresh already spent, or 18-month expiry) →
    // full Government Gateway re-auth required.
    if (response.status === 400 || response.status === 401) {
      throw new RefreshTokenRejectedError(
        `Refresh token rejected by HMRC (${response.status}). Re-authorization via Government Gateway required.`,
      );
    }
    throw new Error(`Token refresh failed (${response.status}): ${text.slice(0, 300)}`);
  }

  return tokenResponseToStored((await response.json()) as TokenEndpointResponse);
}
