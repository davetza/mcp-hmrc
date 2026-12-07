import { describe, it, expect } from "vitest";
import { resolveHmrcUrl } from "../src/core/client.js";

const SANDBOX = "https://test-api.service.hmrc.gov.uk";
const PRODUCTION = "https://api.service.hmrc.gov.uk";

/**
 * resolveHmrcUrl's job is the SSRF/host-switch guard: a tool-supplied path must
 * never escape the configured HMRC origin. (The `..`-segment rejection is the
 * Zod schema's job — see schemas.test.ts.)
 */
describe("resolveHmrcUrl", () => {
  describe("happy path", () => {
    it("resolves a path on the sandbox origin", () => {
      const u = resolveHmrcUrl(SANDBOX, "/national-insurance/sa/1234567890/annual-summary/2025-26");
      expect(u.origin).toBe(SANDBOX);
      expect(u.pathname).toBe("/national-insurance/sa/1234567890/annual-summary/2025-26");
    });

    it("preserves query strings", () => {
      const u = resolveHmrcUrl(SANDBOX, "/accounts/self-assessment/AA000000A/balance?x=1");
      expect(u.origin).toBe(SANDBOX);
      expect(u.searchParams.get("x")).toBe("1");
    });

    it("resolves on the production origin when that base is given", () => {
      const u = resolveHmrcUrl(PRODUCTION, "/individual-income/sa/1234567890/annual-summary/2025-26");
      expect(u.origin).toBe(PRODUCTION);
    });
  });

  describe("SSRF / host-switch containment", () => {
    it("does NOT host-switch on a protocol-relative path (stays on HMRC origin)", () => {
      const u = resolveHmrcUrl(SANDBOX, "//evil.com/x");
      expect(u.origin).toBe(SANDBOX);
    });

    it("does NOT host-switch on an @-authority trick", () => {
      const u = resolveHmrcUrl(SANDBOX, "/@evil.com/x");
      expect(u.origin).toBe(SANDBOX);
    });

    it("rejects a non-leading-slash path", () => {
      expect(() => resolveHmrcUrl(SANDBOX, "national-insurance")).toThrow(/must start with/);
    });
  });
});
