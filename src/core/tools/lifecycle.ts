import { peekTokenStatus } from "../client.js";
import type { HmrcContext } from "../context.js";
import type { WarmthStatus } from "../tokenStore.js";
import { NOT_ADVICE_NOTE } from "../response.js";

export async function hmrcStatus(ctx: HmrcContext): Promise<{
  environment: "sandbox" | "production";
  authorized: boolean;
  expires_at: string | null;
  expires_in_seconds: number | null;
  store: string;
  scopes: string[];
  disclaimer: string;
  warmth?: WarmthStatus | null;
}> {
  const status = await peekTokenStatus(ctx);

  // Surface the scheduled-warmth status if the store provides it (Worker only;
  // the local stdio Keychain store has no cron and omits getWarmth).
  let warmth: WarmthStatus | null | undefined;
  if (typeof ctx.tokenStore.getWarmth === "function") {
    warmth = await ctx.tokenStore.getWarmth();
  }

  return {
    environment: ctx.oauthConfig.environment,
    authorized: status.authorized,
    expires_at: status.expiresAt ? status.expiresAt.toISOString() : null,
    expires_in_seconds: status.expiresAt
      ? Math.round((status.expiresAt.getTime() - Date.now()) / 1000)
      : null,
    store: status.storeDescription,
    scopes: ctx.oauthConfig.scopes,
    disclaimer: NOT_ADVICE_NOTE,
    ...(warmth !== undefined ? { warmth } : {}),
  };
}
