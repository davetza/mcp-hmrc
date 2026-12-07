import { describe, it, expect, vi, afterEach } from "vitest";
import {
  apiGet,
  HmrcAuthError,
  HmrcNotAuthorizedError,
  HmrcNotFoundError,
  HmrcRateLimitError,
  HmrcUpstreamError,
} from "../src/core/client.js";
import type { HmrcContext } from "../src/core/context.js";
import type { HmrcConfig } from "../src/core/config.js";
import type { StoredTokens } from "../src/core/tokenStore.js";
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

const CONFIG: HmrcConfig = {
  clientId: "c",
  clientSecret: "s",
  redirectUri: "https://hmrc-mcp.test/oauth/hmrc/callback",
  environment: "sandbox",
  scopes: ["read:self-assessment"],
  fph: FPH,
};

const SILENT = { info() {}, warn() {}, error() {} };

function freshToken(): StoredTokens {
  return { accessToken: "AT", refreshToken: "RT", expiresAt: new Date(Date.now() + 3600_000) };
}

function ctxWith(store: Partial<HmrcContext["tokenStore"]>): HmrcContext {
  return {
    tokenStore: {
      loadTokens: vi.fn(async () => freshToken()),
      saveTokens: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
      describe: () => "fake",
      ...store,
    } as HmrcContext["tokenStore"],
    oauthConfig: CONFIG,
    logger: SILENT,
  };
}

function resp(body: string, status: number, contentType = "application/json"): Response {
  return new Response(body, { status, headers: { "Content-Type": contentType } });
}

const TOKEN_PATH = "/oauth/token";
function isTokenCall(url: unknown): boolean {
  return new URL(String(url)).pathname === TOKEN_PATH;
}

afterEach(() => vi.unstubAllGlobals());

describe("apiGet — auth preconditions", () => {
  it("throws HmrcNotAuthorizedError and does not call fetch when no tokens", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const ctx = ctxWith({ loadTokens: vi.fn(async () => null) });
    await expect(apiGet(ctx, "/x", "1.0")).rejects.toBeInstanceOf(HmrcNotAuthorizedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("apiGet — success + fraud headers", () => {
  it("returns parsed JSON and sends OTHER_DIRECT fraud headers", async () => {
    const fetchSpy = vi.fn(async () => resp(JSON.stringify({ income: 12000 }), 200));
    vi.stubGlobal("fetch", fetchSpy);
    const out = await apiGet<{ income: number }>(ctxWith({}), "/individual-income/x", "1.2");
    expect(out).toEqual({ income: 12000 });
    const headers = fetchSpy.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["Gov-Client-Connection-Method"]).toBe("OTHER_DIRECT");
    expect(headers["Accept"]).toBe("application/vnd.hmrc.1.2+json");
  });
});

describe("apiGet — error classification", () => {
  it("404 → HmrcNotFoundError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => resp(JSON.stringify({ code: "NOT_FOUND" }), 404)));
    await expect(apiGet(ctxWith({}), "/x", "1.0")).rejects.toBeInstanceOf(HmrcNotFoundError);
  });

  it("429 with Retry-After → HmrcRateLimitError with seconds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("slow", { status: 429, headers: { "Retry-After": "90" } })),
    );
    const err = (await apiGet(ctxWith({}), "/x", "1.0").catch((e) => e)) as HmrcRateLimitError;
    expect(err).toBeInstanceOf(HmrcRateLimitError);
    expect(err.retryAfterSeconds).toBe(90);
  });

  it("429 with no Retry-After → null seconds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("slow", { status: 429 })));
    const err = (await apiGet(ctxWith({}), "/x", "1.0").catch((e) => e)) as HmrcRateLimitError;
    expect(err.retryAfterSeconds).toBeNull();
  });

  it("500 → HmrcUpstreamError carrying the status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    const err = (await apiGet(ctxWith({}), "/x", "1.0").catch((e) => e)) as HmrcUpstreamError;
    expect(err).toBeInstanceOf(HmrcUpstreamError);
    expect(err.status).toBe(500);
  });

  it("generic 4xx → message does NOT leak the HMRC body (no NINO/UTR echo)", async () => {
    const body = JSON.stringify({ message: "UTR 1234567890 is invalid" });
    vi.stubGlobal("fetch", vi.fn(async () => resp(body, 403)));
    const err = (await apiGet(ctxWith({}), "/x", "1.0").catch((e) => e)) as HmrcUpstreamError;
    expect(err).toBeInstanceOf(HmrcUpstreamError);
    expect(err.message).toBe("HMRC API error 403.");
    expect(err.message).not.toContain("1234567890");
  });

  it("200 with non-JSON content-type → HmrcUpstreamError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => resp("OK", 200, "text/plain")));
    await expect(apiGet(ctxWith({}), "/x", "1.0")).rejects.toBeInstanceOf(HmrcUpstreamError);
  });
});

describe("apiGet — 401 refresh-and-retry", () => {
  it("401 → refresh → retry → success (token endpoint hit once, tokens saved)", async () => {
    let apiCalls = 0;
    let tokenCalls = 0;
    const fetchSpy = vi.fn(async (url: unknown) => {
      if (isTokenCall(url)) {
        tokenCalls++;
        return resp(JSON.stringify({ access_token: "AT2", refresh_token: "RT2", expires_in: 14400 }), 200);
      }
      apiCalls++;
      return apiCalls === 1 ? resp("unauth", 401) : resp(JSON.stringify({ ok: true }), 200);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const ctx = ctxWith({}); // loadTokens always returns a fresh token with the same expiry
    const out = await apiGet<{ ok: boolean }>(ctx, "/x", "1.0");
    expect(out).toEqual({ ok: true });
    expect(tokenCalls).toBe(1);
    expect(ctx.tokenStore.saveTokens).toHaveBeenCalledTimes(1);
  });

  it("401 → refresh → retry still 401 → clears tokens + HmrcAuthError", async () => {
    const fetchSpy = vi.fn(async (url: unknown) => {
      if (isTokenCall(url)) {
        return resp(JSON.stringify({ access_token: "AT2", refresh_token: "RT2", expires_in: 14400 }), 200);
      }
      return resp("unauth", 401);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const ctx = ctxWith({});
    await expect(apiGet(ctx, "/x", "1.0")).rejects.toBeInstanceOf(HmrcAuthError);
    expect(ctx.tokenStore.clear).toHaveBeenCalledTimes(1);
  });

  it("check-after-lock: if another caller already refreshed, do NOT spend the refresh token again", async () => {
    const t1: StoredTokens = { accessToken: "AT1", refreshToken: "RT1", expiresAt: new Date(Date.now() + 3600_000) };
    // Different expiry → simulates a concurrent caller having refreshed while we waited for the lock.
    const t2: StoredTokens = { accessToken: "AT2", refreshToken: "RT2", expiresAt: new Date(Date.now() + 7200_000) };
    const loadTokens = vi.fn<[], Promise<StoredTokens>>()
      .mockResolvedValueOnce(t1) // ensureFreshTokens
      .mockResolvedValueOnce(t2); // forceRefresh sees a newer token
    let tokenCalls = 0;
    let apiCalls = 0;
    const fetchSpy = vi.fn(async (url: unknown) => {
      if (isTokenCall(url)) {
        tokenCalls++;
        return resp(JSON.stringify({ access_token: "X", refresh_token: "Y", expires_in: 14400 }), 200);
      }
      apiCalls++;
      return apiCalls === 1 ? resp("unauth", 401) : resp(JSON.stringify({ ok: 1 }), 200);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const ctx = ctxWith({ loadTokens });
    const out = await apiGet<{ ok: number }>(ctx, "/x", "1.0");
    expect(out).toEqual({ ok: 1 });
    expect(tokenCalls).toBe(0); // the refresh endpoint was NOT called — double-spend avoided
  });
});
