import { describe, it, expect } from "vitest";
import { wrap, PAYMENT_LAG_NOTE } from "../src/core/response.js";
import type { TaxYear } from "../src/core/dates.js";

const TY: TaxYear = { startYear: 2025, hmrc: "2025-26" };
const FIXED = new Date("2026-05-22T09:14:00.000Z");

describe("response.wrap", () => {
  it("leads with an unmistakable SANDBOX banner in sandbox", () => {
    const r = wrap({ foo: 1 }, { environment: "sandbox", now: FIXED });
    expect(r.environment).toBe("sandbox");
    expect(r.notice).toMatch(/SANDBOX/);
    expect(r.notice).toMatch(/NOT your real/i);
  });

  it("uses a live-data notice in production", () => {
    const r = wrap({ foo: 1 }, { environment: "production", now: FIXED });
    expect(r.notice).toMatch(/Live HMRC data/);
  });

  it("anchors a tax year to its full date range", () => {
    const r = wrap({}, { environment: "sandbox", taxYear: TY, now: FIXED });
    expect(r.taxYear).toEqual({ hmrc: "2025-26", range: "6 April 2025 to 5 April 2026" });
  });

  it("omits taxYear when none supplied", () => {
    const r = wrap({}, { environment: "sandbox", now: FIXED });
    expect(r.taxYear).toBeUndefined();
  });

  it("records the figure status and retrieval timestamp", () => {
    const r = wrap({}, { environment: "sandbox", status: "payment-on-account", now: FIXED });
    expect(r.status).toBe("payment-on-account");
    expect(r.retrievedAt).toBe("2026-05-22T09:14:00.000Z");
  });

  it("passes notes through (e.g. the payment-lag caveat)", () => {
    const r = wrap({}, { environment: "sandbox", notes: [PAYMENT_LAG_NOTE], now: FIXED });
    expect(r.notes).toContain(PAYMENT_LAG_NOTE);
  });

  it("passes data through untouched and never coerces missing values to 0", () => {
    const payload = { payableAmount: null, overdueAmount: 0, pendingAmount: 12.5 };
    const r = wrap(payload, { environment: "sandbox", now: FIXED });
    expect(r.data).toEqual({ payableAmount: null, overdueAmount: 0, pendingAmount: 12.5 });
  });
});
