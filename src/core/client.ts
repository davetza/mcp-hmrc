import { hmrcApiOrigin, hmrcUrls } from "./config.js";
import type { HmrcContext } from "./context.js";
import { buildFraudPreventionHeaders } from "./fph.js";
import { refreshAccessToken, RefreshTokenRejectedError } from "./hmrcAuth.js";
import type { StoredTokens } from "./tokenStore.js";

// Pre-emptively refresh when the access token is within this window of expiry.
// 60s on a 4h token (~0.4% of its life) is a small buffer that absorbs clock
// skew + token-endpoint latency without manufacturing needless rotations.
const REFRESH_BUFFER_MS = 60 * 1000;

export class HmrcNotAuthorizedError extends Error {
  readonly name = "HmrcNotAuthorizedError" as const;
  constructor(
    message = "HMRC is not authorized. Run `hmrc_authorize` (or visit the authorize URL) to sign in with Government Gateway.",
  ) {
    super(message);
  }
}

export class HmrcAuthError extends Error {
  readonly name = "HmrcAuthError" as const;
}

/** 404 / no-data — frequently means "no record" or "not enrolled in MTD", not a bug. */
export class HmrcNotFoundError extends Error {
  readonly name = "HmrcNotFoundError" as const;
  constructor(
    public readonly bodyPreview: string,
    message: string,
  ) {
    super(message);
  }
}

export class HmrcRateLimitError extends Error {
  readonly name = "HmrcRateLimitError" as const;
  constructor(
    public readonly retryAfterSeconds: number | null,
    message: string,
  ) {
    super(message);
  }
}

export class HmrcUpstreamError extends Error {
  readonly name = "HmrcUpstreamError" as const;
  constructor(
    public readonly status: number,
    public readonly bodyPreview: string,
    message: string,
  ) {
    super(message);
  }
}

// Module-global mutex: serializes load-decide-refresh-save across concurrent
// callers within the same process / Worker isolate. HMRC's refresh tokens are
// single-use and rotate on every refresh, so an unserialized double-refresh
// would spend the token twice → invalid_grant → full Government Gateway re-auth.
let authMutex: Promise<unknown> = Promise.resolve(null);

function withAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = authMutex.then(() => fn()).catch(async (err) => Promise.reject(err));
  authMutex = next.catch(() => null);
  return next;
}

async function refreshUnderLock(ctx: HmrcContext, current: StoredTokens): Promise<StoredTokens> {
  try {
    const next = await refreshAccessToken(ctx.oauthConfig, current.refreshToken);
    // Atomic pair write: the new access+refresh+expiry replace the old tuple in
    // a single store write (single KV key / single Keychain item).
    await ctx.tokenStore.saveTokens(next);
    return next;
  } catch (err) {
    if (err instanceof RefreshTokenRejectedError) {
      await ctx.tokenStore.clear();
      throw new HmrcAuthError(
        "Refresh token was rejected by HMRC (tokens last up to 18 months). Tokens cleared. Run `hmrc_authorize` to re-authorize via Government Gateway.",
      );
    }
    throw err;
  }
}

async function ensureFreshTokens(ctx: HmrcContext): Promise<StoredTokens> {
  return withAuthLock(async () => {
    const current = await ctx.tokenStore.loadTokens();
    if (!current) {
      throw new HmrcNotAuthorizedError();
    }
    const msUntilExpiry = current.expiresAt.getTime() - Date.now();
    if (msUntilExpiry > REFRESH_BUFFER_MS) {
      return current;
    }
    ctx.logger.info(
      `Access token expires in ${Math.round(msUntilExpiry / 1000)}s; refreshing pre-emptively.`,
    );
    return refreshUnderLock(ctx, current);
  });
}

/**
 * Reactive refresh after a 401. `staleExpiresAt` is the expiry of the token that
 * just failed; if, after acquiring the lock, the stored token has a different
 * expiry, another caller already refreshed while we waited — return that token
 * instead of refreshing again. Without this check-after-lock, two concurrent
 * 401s would each spend the single-use refresh token, the second producing
 * `invalid_grant` and forcing a full Government Gateway re-auth.
 */
async function forceRefresh(ctx: HmrcContext, staleExpiresAt: Date): Promise<StoredTokens> {
  return withAuthLock(async () => {
    const current = await ctx.tokenStore.loadTokens();
    if (!current) {
      throw new HmrcNotAuthorizedError();
    }
    if (current.expiresAt.getTime() !== staleExpiresAt.getTime()) {
      // Someone else already refreshed while we held back on the lock.
      return current;
    }
    return refreshUnderLock(ctx, current);
  });
}

interface RawApiResult<T> {
  status: number;
  data?: T;
  bodyText: string;
  headers: Headers;
}

/**
 * Resolve a tool-supplied path to a fully-qualified HMRC API URL with
 * traversal/SSRF containment, anchored to the environment's API origin.
 *
 * Concatenate-then-parse so `..` sequences normalize away, then verify the
 * result stayed on the configured HMRC origin (sandbox or production). The
 * origin guard is load-bearing; the Zod schema rejecting `..` is a second line.
 *
 * Exported for unit testing.
 */
export function resolveHmrcUrl(apiBase: string, path: string): URL {
  if (!path.startsWith("/")) {
    throw new Error(`Path must start with '/'; got: ${path}`);
  }
  const expectedOrigin = new URL(apiBase).origin;
  const resolved = new URL(`${apiBase}${path}`);
  if (resolved.origin !== expectedOrigin) {
    throw new Error(`Resolved URL escaped HMRC origin: ${resolved.origin}`);
  }
  return resolved;
}

function acceptHeader(version: string): string {
  return `application/vnd.hmrc.${version}+json`;
}

async function executeOnce<T>(
  ctx: HmrcContext,
  path: string,
  version: string,
  token: string,
): Promise<RawApiResult<T>> {
  const apiBase = hmrcUrls(ctx.oauthConfig.environment).apiBase;
  const resolved = resolveHmrcUrl(apiBase, path);
  const response = await fetch(resolved.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: acceptHeader(version),
      // Fraud-prevention headers are mandatory on SA/Income-Tax (MTD) APIs.
      ...buildFraudPreventionHeaders(ctx.oauthConfig.fph),
    },
  });
  const bodyText = await response.text();
  let data: T | undefined;
  if (bodyText.length > 0 && response.headers.get("content-type")?.includes("json")) {
    try {
      data = JSON.parse(bodyText) as T;
    } catch {
      /* surfaced as upstream error below */
    }
  }
  return { status: response.status, data, bodyText, headers: response.headers };
}

/**
 * GET an HMRC API path with the given Accept version. Handles:
 *  - pre-emptive refresh within REFRESH_BUFFER_MS of expiry
 *  - reactive refresh-and-retry once on 401
 *  - discriminated 404 (no record / not enrolled) / 429 / 5xx surfaces
 */
export async function apiGet<T>(ctx: HmrcContext, path: string, version: string): Promise<T> {
  const tokens = await ensureFreshTokens(ctx);

  let result = await executeOnce<T>(ctx, path, version, tokens.accessToken);

  if (result.status === 401) {
    ctx.logger.warn(`401 from ${path}; refreshing and retrying once.`);
    const refreshed = await forceRefresh(ctx, tokens.expiresAt);
    result = await executeOnce<T>(ctx, path, version, refreshed.accessToken);
    if (result.status === 401) {
      await ctx.tokenStore.clear();
      throw new HmrcAuthError(
        "Authorization failed after token refresh. Tokens cleared. Run `hmrc_authorize`.",
      );
    }
  }

  if (result.status === 404) {
    throw new HmrcNotFoundError(
      result.bodyText.slice(0, 300),
      "HMRC returned 404 (no matching record). This often means there is no data for this tax year, or you are not enrolled in the relevant scheme (e.g. Making Tax Digital for Income Tax).",
    );
  }

  if (result.status === 429) {
    const retryAfter = result.headers.get("retry-after");
    const seconds = retryAfter ? Number.parseInt(retryAfter, 10) : null;
    throw new HmrcRateLimitError(
      Number.isFinite(seconds as number) ? (seconds as number) : null,
      `HMRC rate-limit (429). ${retryAfter ? `Retry after ${retryAfter}s.` : "No Retry-After header."}`,
    );
  }

  if (result.status >= 500) {
    throw new HmrcUpstreamError(
      result.status,
      result.bodyText.slice(0, 300),
      `HMRC upstream error ${result.status}.`,
    );
  }

  if (result.status < 200 || result.status >= 300) {
    // Do NOT echo the raw HMRC body into the surfaced message — HMRC validation
    // errors can repeat the offending NINO/UTR. Keep status only; bodyPreview is
    // retained on the error object for local debugging but is not surfaced.
    throw new HmrcUpstreamError(
      result.status,
      result.bodyText.slice(0, 300),
      `HMRC API error ${result.status}.`,
    );
  }

  if (!result.data) {
    throw new HmrcUpstreamError(
      result.status,
      result.bodyText.slice(0, 300),
      "HMRC returned non-JSON or empty body where JSON was expected.",
    );
  }

  return result.data;
}

/** Read-only token status. Does not refresh, does not throw on missing tokens. */
export async function peekTokenStatus(
  ctx: HmrcContext,
): Promise<{ authorized: boolean; expiresAt: Date | null; storeDescription: string }> {
  const tokens = await ctx.tokenStore.loadTokens();
  if (!tokens) {
    return { authorized: false, expiresAt: null, storeDescription: ctx.tokenStore.describe() };
  }
  return {
    authorized: true,
    expiresAt: tokens.expiresAt,
    storeDescription: ctx.tokenStore.describe(),
  };
}
