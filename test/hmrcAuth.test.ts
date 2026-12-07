import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildAuthorizeURL,
  exchangeCodeForTokens,
  refreshAccessToken,
  RefreshTokenRejectedError,
} from "../src/core/hmrcAuth.js";
import type { HmrcConfig } from "../src/core/config.js";
import type { FphConfig } from "../src/core/fph.js";

const FPH: FphConfig = {
  deviceId: "d",
  osUserId: "u",
  localIps: ["1.2.3.4"],
  macAddresses: ["AA:BB:CC:DD:EE:FF"],
  timezone: "UTC+00:00",
  clientUserAgent: "test/agent",
  vendorProductName: "hmrc-mcp",
  vendorVersion: "0.1.0",
};

function cfg(overrides: Partial<HmrcConfig> = {}): HmrcConfig {
  return {
    clientId: "client-123",
    clientSecret: "secret-456",
    redirectUri: "https://hmrc-mcp.test/oauth/hmrc/callback",
    environment: "sandbox",
    scopes: ["read:self-assessment", "read:individual-income"],
    fph: FPH,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("buildAuthorizeURL", () => {
  it("joins scopes with a space (not a comma)", () => {
    const url = new URL(buildAuthorizeURL(cfg(), "state-abc"));
    expect(url.searchParams.get("scope")).toBe("read:self-assessment read:individual-income");
  });

  it("uses the sandbox authorize host in sandbox", () => {
    expect(buildAuthorizeURL(cfg({ environment: "sandbox" }), "s")).toMatch(
      /^https:\/\/test-www\.tax\.service\.gov\.uk\/oauth\/authorize/,
    );
  });

  it("uses the production authorize host in production", () => {
    expect(buildAuthorizeURL(cfg({ environment: "production" }), "s")).toMatch(
      /^https:\/\/www\.tax\.service\.gov\.uk\/oauth\/authorize/,
    );
  });

  it("includes response_type=code, client_id, state and redirect_uri", () => {
    const url = new URL(buildAuthorizeURL(cfg(), "state-abc"));
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("redirect_uri")).toBe("https://hmrc-mcp.test/oauth/hmrc/callback");
  });
});

describe("refreshAccessToken", () => {
  it("400 → RefreshTokenRejectedError (single-use spent / expired)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "invalid_grant" }, 400)));
    await expect(refreshAccessToken(cfg(), "rtok")).rejects.toBeInstanceOf(RefreshTokenRejectedError);
  });

  it("401 → RefreshTokenRejectedError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "unauthorized" }, 401)));
    await expect(refreshAccessToken(cfg(), "rtok")).rejects.toBeInstanceOf(RefreshTokenRejectedError);
  });

  it("500 → plain Error, NOT RefreshTokenRejectedError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    const err = await refreshAccessToken(cfg(), "rtok").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(RefreshTokenRejectedError);
  });

  it("200 → StoredTokens with expiry ≈ now + expires_in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ access_token: "a", refresh_token: "r", expires_in: 3600 })),
    );
    const before = Date.now();
    const t = await refreshAccessToken(cfg(), "rtok");
    expect(t.accessToken).toBe("a");
    expect(t.refreshToken).toBe("r");
    expect(t.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3600_000 - 2000);
    expect(t.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 3600_000 + 2000);
  });

  it("200 with no expires_in → falls back to a 4h lifetime", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ access_token: "a", refresh_token: "r" })),
    );
    const before = Date.now();
    const t = await refreshAccessToken(cfg(), "rtok");
    expect(t.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 4 * 3600_000 - 2000);
  });

  it("posts to the sandbox token endpoint", async () => {
    const spy = vi.fn(async () => jsonResponse({ access_token: "a", refresh_token: "r", expires_in: 1 }));
    vi.stubGlobal("fetch", spy);
    await refreshAccessToken(cfg(), "rtok");
    expect(String(spy.mock.calls[0][0])).toBe("https://test-api.service.hmrc.gov.uk/oauth/token");
  });
});

describe("exchangeCodeForTokens", () => {
  it("non-OK → throws Error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad code", { status: 400 })));
    await expect(exchangeCodeForTokens(cfg(), "code")).rejects.toThrow(/400/);
  });

  it("200 → StoredTokens", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ access_token: "a", refresh_token: "r", expires_in: 14400 })),
    );
    const t = await exchangeCodeForTokens(cfg(), "code");
    expect(t).toMatchObject({ accessToken: "a", refreshToken: "r" });
    expect(t.expiresAt).toBeInstanceOf(Date);
  });
});
