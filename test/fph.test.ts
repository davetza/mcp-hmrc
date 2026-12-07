import { describe, it, expect } from "vitest";
import { buildFraudPreventionHeaders, type FphConfig } from "../src/core/fph.js";

function validConfig(overrides: Partial<FphConfig> = {}): FphConfig {
  return {
    deviceId: "11111111-2222-3333-4444-555555555555",
    osUserId: "david",
    localIps: ["192.168.1.20", "10.0.0.5"],
    macAddresses: ["AA:BB:CC:DD:EE:FF"],
    timezone: "UTC+01:00",
    clientUserAgent: "Linux/Cloudflare-Workers/Cloudflare/edge",
    vendorProductName: "hmrc-mcp",
    vendorVersion: "0.1.0",
    ...overrides,
  };
}

const FIXED = new Date("2026-05-22T10:00:00.000Z");

describe("buildFraudPreventionHeaders (OTHER_DIRECT)", () => {
  it("declares the OTHER_DIRECT connection method", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    expect(h["Gov-Client-Connection-Method"]).toBe("OTHER_DIRECT");
  });

  it("emits every required OTHER_DIRECT header", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    for (const key of [
      "Gov-Client-Connection-Method",
      "Gov-Client-Device-ID",
      "Gov-Client-User-IDs",
      "Gov-Client-Timezone",
      "Gov-Client-Local-IPs",
      "Gov-Client-Local-IPs-Timestamp",
      "Gov-Client-MAC-Addresses",
      "Gov-Client-User-Agent",
      "Gov-Vendor-Product-Name",
      "Gov-Vendor-Version",
    ]) {
      expect(h[key], `missing ${key}`).toBeTruthy();
    }
  });

  it("includes NO browser-derived headers (the reason OTHER_DIRECT is satisfiable headless)", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    for (const forbidden of [
      "Gov-Client-Screens",
      "Gov-Client-Window-Size",
      "Gov-Client-Browser-JS-User-Agent",
      "Gov-Client-Browser-Plugins",
      "Gov-Client-Public-Port",
    ]) {
      expect(h[forbidden]).toBeUndefined();
    }
  });

  it("formats Gov-Client-User-IDs as os=<user>", () => {
    const h = buildFraudPreventionHeaders(validConfig({ osUserId: "da vid" }), FIXED);
    expect(h["Gov-Client-User-IDs"]).toBe("os=da%20vid");
  });

  it("comma-joins and percent-encodes local IPs and MACs", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    expect(h["Gov-Client-Local-IPs"]).toBe("192.168.1.20,10.0.0.5");
    expect(h["Gov-Client-MAC-Addresses"]).toBe("AA%3ABB%3ACC%3ADD%3AEE%3AFF");
  });

  it("uses an ISO-8601 timestamp for the local-IPs timestamp", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    expect(h["Gov-Client-Local-IPs-Timestamp"]).toBe("2026-05-22T10:00:00.000Z");
  });

  it("formats Gov-Vendor-Version as product=version", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    expect(h["Gov-Vendor-Version"]).toBe("hmrc-mcp=0.1.0");
  });

  it("omits Gov-Vendor-License-IDs when none configured", () => {
    const h = buildFraudPreventionHeaders(validConfig(), FIXED);
    expect(h["Gov-Vendor-License-IDs"]).toBeUndefined();
  });

  it("includes Gov-Vendor-License-IDs when configured", () => {
    const h = buildFraudPreventionHeaders(validConfig({ vendorLicenseIds: { "hmrc-mcp": "abc" } }), FIXED);
    expect(h["Gov-Vendor-License-IDs"]).toBe("hmrc-mcp=abc");
  });

  it("throws on an empty required field", () => {
    expect(() => buildFraudPreventionHeaders(validConfig({ deviceId: "" }), FIXED)).toThrow(/deviceId/);
  });

  it("throws when there are no local IPs", () => {
    expect(() => buildFraudPreventionHeaders(validConfig({ localIps: [] }), FIXED)).toThrow(/local IP/);
  });

  it("throws when there are no MAC addresses", () => {
    expect(() => buildFraudPreventionHeaders(validConfig({ macAddresses: [] }), FIXED)).toThrow(/MAC/);
  });
});
