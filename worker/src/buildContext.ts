import type { HmrcConfig, HmrcEnvironment } from "../../src/core/config.js";
import { DEFAULT_SCOPES } from "../../src/core/config.js";
import type { HmrcContext } from "../../src/core/context.js";
import type { FphConfig } from "../../src/core/fph.js";

import type { Env } from "./env.js";
import { KVTokenStore } from "./upstream/kvStore.js";
import { consoleLogger } from "./log.js";

const VERSION = "0.1.0";

/**
 * Inner HMRC OAuth callback URL. Namespaced under /oauth/hmrc/ to sit cleanly
 * alongside the library-owned /oauth/* endpoints (token, register).
 */
export function hmrcCallbackURL(env: Env): string {
  return `https://${env.WORKER_PUBLIC_HOST}/oauth/hmrc/callback`;
}

function parseEnvironment(value: string | undefined): HmrcEnvironment {
  return value === "production" ? "production" : "sandbox";
}

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function buildFph(env: Env): FphConfig {
  return {
    deviceId: env.FPH_DEVICE_ID,
    osUserId: env.FPH_OS_USER_ID,
    localIps: splitList(env.FPH_LOCAL_IPS),
    macAddresses: splitList(env.FPH_MAC_ADDRESSES),
    timezone: env.FPH_TIMEZONE,
    clientUserAgent: env.FPH_CLIENT_USER_AGENT,
    vendorProductName: env.FPH_VENDOR_PRODUCT_NAME ?? "hmrc-mcp",
    vendorVersion: env.FPH_VENDOR_VERSION ?? VERSION,
  };
}

function buildOAuthConfig(env: Env): HmrcConfig {
  return {
    clientId: env.HMRC_CLIENT_ID,
    clientSecret: env.HMRC_CLIENT_SECRET,
    redirectUri: hmrcCallbackURL(env),
    environment: parseEnvironment(env.HMRC_ENV),
    scopes: [...DEFAULT_SCOPES],
    nino: env.HMRC_NINO,
    utr: env.HMRC_UTR,
    fph: buildFph(env),
  };
}

export function buildContext(env: Env): HmrcContext {
  return {
    tokenStore: new KVTokenStore(env.HMRC_KV),
    oauthConfig: buildOAuthConfig(env),
    logger: consoleLogger,
  };
}
