/**
 * Bindings exposed on the Worker's `env` object. Non-public values are Wrangler
 * secrets (`wrangler secret put`); public/non-sensitive values are `[vars]` in
 * wrangler.toml.
 */
export interface Env {
  /**
   * KV namespace REQUIRED by @cloudflare/workers-oauth-provider. Holds issued
   * access tokens, refresh tokens, registered clients, PKCE state. The library
   * expects exactly this binding name.
   */
  OAUTH_KV: KVNamespace;

  /**
   * KV namespace holding the SINGLE upstream HMRC token tuple (access + refresh
   * + expiry). Read on every MCP request; refreshed under the in-isolate mutex
   * in core/client.ts. Separate from OAUTH_KV by concern.
   */
  HMRC_KV: KVNamespace;

  /** wrangler secret. HMRC application client id. */
  HMRC_CLIENT_ID: string;
  /** wrangler secret. HMRC application client secret. */
  HMRC_CLIENT_SECRET: string;

  /** Pre-shared admin secret gating /authorize completion (wrangler secret). */
  ADMIN_SECRET: string;
  /** HMAC key for the inner HMRC CSRF state (wrangler secret). */
  STATE_SIGNING_SECRET: string;

  /** Public origin of this worker, e.g. "hmrc-mcp.example.com" (var). */
  WORKER_PUBLIC_HOST: string;

  /** "sandbox" (default) or "production" (var). Selects HMRC base URLs. */
  HMRC_ENV?: string;

  /**
   * Single-tenant taxpayer identifiers (wrangler secrets — sensitive PII).
   * In sandbox these are the HMRC test user's generated values.
   */
  HMRC_NINO?: string;
  HMRC_UTR?: string;

  // ---- Fraud-prevention header identity (operator-supplied; HMRC validates) --
  /** Stable device UUID (wrangler secret). */
  FPH_DEVICE_ID: string;
  /** OS account username on the originating host (wrangler secret). */
  FPH_OS_USER_ID: string;
  /** Comma-separated local/LAN IPs of the originating host (non-sensitive var; set in wrangler.toml). */
  FPH_LOCAL_IPS: string;
  /** Comma-separated MAC addresses of the originating host (wrangler secret). */
  FPH_MAC_ADDRESSES: string;
  /** UTC offset, e.g. "UTC+01:00" (var). */
  FPH_TIMEZONE: string;
  /** Gov-Client-User-Agent string (var). */
  FPH_CLIENT_USER_AGENT: string;
  /** Vendor product name (var). Defaults to "hmrc-mcp". */
  FPH_VENDOR_PRODUCT_NAME?: string;
  /** Vendor version (var). Defaults to the package version. */
  FPH_VENDOR_VERSION?: string;

  /**
   * Workers Rate Limiting binding gating POST /oauth/register against DCR flood.
   * Configured in wrangler.toml `[[unsafe.bindings]]`.
   */
  DCR_RATELIMIT: { limit: (opts: { key: string }) => Promise<{ success: boolean }> };
}
