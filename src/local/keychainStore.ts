import { Entry } from "@napi-rs/keyring";
import type { StoredTokens, TokenStore } from "../core/tokenStore.js";

const SERVICE = "com.example.hmrc-mcp";
// Single account holding the whole token tuple as JSON. A single write keeps the
// save atomic: HMRC refresh tokens are single-use and rotate on every refresh,
// so a torn write (access updated, refresh stale) would spend a half-stored
// token → invalid_grant → full Government Gateway re-auth. One item avoids that.
const ACCOUNT = "token_bundle";

interface KeychainPayload {
  access_token: string;
  refresh_token: string;
  expires_at_ms: number;
}

function entry(): Entry {
  return new Entry(SERVICE, ACCOUNT);
}

export class KeychainTokenStore implements TokenStore {
  async saveTokens(t: StoredTokens): Promise<void> {
    const payload: KeychainPayload = {
      access_token: t.accessToken,
      refresh_token: t.refreshToken,
      expires_at_ms: t.expiresAt.getTime(),
    };
    entry().setPassword(JSON.stringify(payload));
  }

  async loadTokens(): Promise<StoredTokens | null> {
    let raw: string | null;
    try {
      raw = entry().getPassword();
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<KeychainPayload>;
      if (
        typeof parsed.access_token !== "string" ||
        typeof parsed.refresh_token !== "string" ||
        typeof parsed.expires_at_ms !== "number" ||
        !Number.isFinite(parsed.expires_at_ms)
      ) {
        return null;
      }
      return {
        accessToken: parsed.access_token,
        refreshToken: parsed.refresh_token,
        expiresAt: new Date(parsed.expires_at_ms),
      };
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    try {
      entry().deletePassword();
    } catch {
      /* best-effort */
    }
  }

  describe(): string {
    return `macOS Keychain (service=${SERVICE})`;
  }
}
